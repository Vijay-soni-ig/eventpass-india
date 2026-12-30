import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Managed payments: ExhibitTix collects for an organizer who has no payment account, keeps what it owes them, and
 * the platform pays them out. One test follows the organizer (starts on the option, adds a bank account, a sale shows
 * up as money coming up); one follows the platform admin paying a waiting request.
 * The seeded payout comes from e2e/seed-managed-payments.cjs.
 */

const PASSWORD = "DevPassword123!";
const withToken = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const signIn = (page: Page, token: string) => page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);

async function login(request: APIRequestContext, email: string) {
  const response = await request.post("/api/auth/login", { data: { email, password: PASSWORD } });
  expect(response.status(), `login failed for ${email}: ${await response.text()}`).toBe(200);
  return (await response.json()).token as string;
}

async function signup(request: APIRequestContext, label: string, userType: "organizer" | "visitor") {
  const response = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email: `e2e-managed-${label}-${Date.now()}@example.com`, password: PASSWORD, fullName: `E2E Managed ${label}`, userType },
  });
  expect(response.status(), `signup failed: ${await response.text()}`).toBe(201);
  const body = await response.json();
  const token = body.token as string;
  if (userType === "organizer") {
    const profile = await request.put("/api/organizer/profile", {
      headers: withToken(token),
      data: {
        businessType: "Private Limited",
        address: "12 Ashram Road, Navrangpura, Ahmedabad 380009",
        city: "Ahmedabad",
        state: "Gujarat",
        country: "India",
        description: "E2E organizer for managed payments.",
        website: "https://example.com",
        slug: `e2e-managed-${label}-${Date.now()}`,
        publicProfileEnabled: false,
      },
    });
    expect(profile.status(), `organizer setup failed: ${await profile.text()}`).toBe(200);
  }
  return { token, email: body.user.email as string };
}

async function setManagedPayments(request: APIRequestContext, adminToken: string, enabled: boolean) {
  const response = await request.put("/api/platform/payouts/settings", {
    headers: withToken(adminToken),
    data: { managedPaymentsEnabled: enabled, payoutHoldDays: 3, minimumPayoutAmount: 500 },
  });
  expect(response.status(), await response.text()).toBe(200);
}

test("an organizer without a payment account lets ExhibitTix collect, adds a bank account, and sees a sale as money coming up", async ({ page, request }) => {
  test.setTimeout(120_000);
  const adminToken = await login(request, "platform.admin@eventpass.test");
  await setManagedPayments(request, adminToken, true);
  try {
    const organizer = await signup(request, "organizer", "organizer");
    await signIn(page, organizer.token);

    // --- Settings: the option is already on; add the bank account ------------------------------------------------------
    await page.goto("/organizer/settings?tab=payments");
    await expect(page.getByText("Let ExhibitTix collect and pay you")).toBeVisible();
    // A new organizer starts with ExhibitTix collecting, and is not asked for a Razorpay account.
    await expect(page.getByRole("switch", { name: /Collect payments through ExhibitTix/ })).toBeChecked();
    await expect(page.getByText("Use your own Razorpay account (optional)")).toBeVisible();
    await expect(page.getByLabel("Key ID")).toHaveCount(0);
    await expect(page.getByText("Where we pay you")).toBeVisible();

    await page.getByLabel("Name on the bank account").fill("Asha Rao");
    await page.getByLabel("Account number").fill("123456789012");
    await page.getByLabel("IFSC code").fill("HDFC0001234");
    await page.getByRole("button", { name: "Save bank account" }).click();
    await expect(page.getByText(/account XXXXXX9012/)).toBeVisible();
    // The full number is never shown back.
    await expect(page.getByText("123456789012")).toHaveCount(0);

    // --- A visitor buys a paid ticket; the organizer has no gateway of their own ---------------------------------
    const title = `E2E Managed Event ${Date.now()}`;
    const created = await request.post("/api/events", {
      headers: withToken(organizer.token),
      data: { eventType: "CONFERENCE", title, city: "Ahmedabad", venue: "E2E Hall", startDate: "2027-12-10", endDate: "2027-12-11", status: "DRAFT", visibility: "public", modules: ["TICKETING"] },
    });
    expect(created.status(), await created.text()).toBe(201);
    const eventId = (await created.json()).event.id as string;
    expect((await request.post(`/api/events/${eventId}/publish`, { headers: withToken(organizer.token) })).status()).toBe(200);
    const ticketType = await request.post("/api/organizer/event-tickets", {
      headers: withToken(organizer.token),
      data: { eventId, name: "E2E Managed Pass", price: 1000, currency: "INR", capacity: 10, maxPerOrder: 2, status: "ACTIVE" },
    });
    expect(ticketType.status(), await ticketType.text()).toBe(201);
    const ticketTypeId = (await ticketType.json()).ticket.id as string;

    const visitor = await signup(request, "visitor", "visitor");
    const reservation = await request.post("/api/event-ticket-reservations", {
      headers: withToken(visitor.token),
      data: { eventTicketTypeId: ticketTypeId, attendeeName: "E2E Managed Buyer", attendeeEmail: visitor.email, quantity: 1 },
    });
    expect(reservation.status(), await reservation.text()).toBe(201);
    const order = await request.post("/api/event-ticket-orders", { headers: withToken(visitor.token), data: { reservationId: (await reservation.json()).reservation.id } });
    expect(order.status(), await order.text()).toBe(201);
    const paymentId = (await order.json()).payment.id as string;
    const captured = await request.post(`/api/payments/${paymentId}/mock-complete`, { headers: withToken(visitor.token), data: { outcome: "success" } });
    expect(captured.status(), await captured.text()).toBe(200);

    // --- Payments: the sale is money coming up, and a payout cannot be requested yet -----------------------------
    await page.goto("/organizer/payments");
    await expect(page.getByText("Your payouts")).toBeVisible();
    const comingUp = page.getByText("Coming up").locator("xpath=..");
    await expect(comingUp).not.toContainText("₹0.00");
    await expect(page.getByRole("button", { name: "Request payout" })).toBeDisabled();

    const state = await (await request.get("/api/organizer/payouts", { headers: withToken(organizer.token) })).json();
    expect(state.organizers[0].mode).toBe("PLATFORM_MANAGED");
    expect(state.organizers[0].balance.pending).toBeGreaterThan(0);
    expect(state.organizers[0].balance.available).toBe(0);

    // --- Identity check: no payouts until ExhibitTix has verified the organizer and matched the bank account ------
    await expect(page.getByText(/still verifying your organizer details/)).toBeVisible();
    const organizerId = state.organizers[0].organizer.id as string;
    const waiting = await (await request.get("/api/platform/payouts/bank-accounts", { headers: withToken(adminToken) })).json();
    expect(waiting.accounts.some((account: { organizerId: string; accountNumberMasked: string }) => account.organizerId === organizerId && account.accountNumberMasked === "XXXXXX9012")).toBe(true);
    const shown = waiting.accounts.find((account: { organizerId: string }) => account.organizerId === organizerId);
    expect((await request.post(`/api/platform/payouts/bank-accounts/${organizerId}/verify`, { headers: withToken(adminToken), data: { updatedAt: shown.updatedAt } })).status()).toBe(200);
    expect((await request.patch(`/api/platform/organizers/${organizerId}/kyc`, { headers: withToken(adminToken), data: { verified: true, reason: "Documents checked in test" } })).status()).toBe(200);
    await page.reload();
    await expect(page.getByText("Your payouts")).toBeVisible();
    await expect(page.getByText(/still verifying your organizer details|checking that your bank account/)).toHaveCount(0);
  } finally {
    await setManagedPayments(request, adminToken, false);
  }
});

test("a platform admin pays a waiting payout request and records the bank reference", async ({ page, request }) => {
  test.setTimeout(90_000);
  const adminToken = await login(request, "platform.admin@eventpass.test");
  await signIn(page, adminToken);
  await page.goto("/platform/payouts");
  await expect(page.getByRole("heading", { level: 1, name: "Payouts" })).toBeVisible();

  const requests = page.getByRole("region", { name: "Payout requests" });
  const row = requests.getByRole("row", { name: /E2E Managed Organizer/ });
  await expect(row).toContainText("₹1,200.00");
  await expect(row).toContainText("XXXXXX4321");

  await row.getByRole("button", { name: "Mark as paid" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Mark as paid" })).toBeDisabled();
  await dialog.getByLabel("Bank reference (UTR)").fill("UTR-E2E-1");
  await dialog.getByRole("button", { name: "Mark as paid" }).click();
  await expect(page.getByText("Marked as paid.")).toBeVisible();
  await expect(requests.getByRole("row", { name: /E2E Managed Organizer/ })).toHaveCount(0);

  await requests.getByRole("combobox", { name: "Filter payout requests" }).click();
  await page.getByRole("option", { name: "Paid", exact: true }).click();
  await expect(requests.getByRole("row", { name: /E2E Managed Organizer/ })).toContainText("Ref UTR-E2E-1");
});

test("a platform admin sees a bank account that still needs checking and confirms it", async ({ page, request }) => {
  test.setTimeout(90_000);
  const adminToken = await login(request, "platform.admin@eventpass.test");
  await signIn(page, adminToken);
  await page.goto("/platform/payouts");
  const checks = page.getByRole("region", { name: "Bank accounts to check" });
  await expect(checks).toBeVisible();
  const row = checks.getByRole("row", { name: /E2E Managed Organizer/ });
  await expect(row).toContainText("E2E Holder");
  await expect(row).toContainText("XXXXXX4321");
  await row.getByRole("button", { name: "Name matches, confirm" }).click();
  await expect(page.getByText(/bank account is confirmed/)).toBeVisible();
  await expect(checks.getByRole("row", { name: /E2E Managed Organizer/ })).toHaveCount(0);
});
