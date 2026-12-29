import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Cancelling an event from the organizer hub: the dialog states how many orders are
 * refunded and the total, and after cancelling the hub shows refund progress.
 * Runs against the mock payment provider, where a refund stays pending until confirmed.
 */

const PASSWORD = "DevPassword123!";
const withToken = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const signIn = (page: Page, token: string) => page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);

async function signup(request: APIRequestContext, label: string, userType: "organizer" | "visitor") {
  const response = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email: `e2e-cancel-${label}-${Date.now()}@example.com`, password: PASSWORD, fullName: `E2E Cancel ${label}`, userType },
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
        description: "E2E organizer for event cancellation.",
        website: "https://example.com",
        slug: `e2e-cancel-${label}-${Date.now()}`,
        publicProfileEnabled: false,
      },
    });
    expect(profile.status(), `organizer setup failed: ${await profile.text()}`).toBe(200);
  }
  return { token, email: body.user.email as string };
}

test("an organizer cancels a published event, sees the refund total first, then follows refund progress", async ({ page, request }) => {
  test.setTimeout(120_000);
  const organizer = await signup(request, "organizer", "organizer");
  const title = `E2E Cancel Event ${Date.now()}`;

  const created = await request.post("/api/events", {
    headers: withToken(organizer.token),
    data: { eventType: "CONFERENCE", title, city: "Ahmedabad", venue: "E2E Hall", startDate: "2027-12-10", endDate: "2027-12-11", status: "DRAFT", visibility: "public", modules: ["TICKETING"] },
  });
  expect(created.status(), await created.text()).toBe(201);
  const eventId = (await created.json()).event.id as string;
  const published = await request.post(`/api/events/${eventId}/publish`, { headers: withToken(organizer.token) });
  expect(published.status(), await published.text()).toBe(200);
  const ticketType = await request.post("/api/organizer/event-tickets", {
    headers: withToken(organizer.token),
    data: { eventId, name: "E2E Paid Pass", price: 599, currency: "INR", capacity: 10, maxPerOrder: 2, status: "ACTIVE" },
  });
  expect(ticketType.status(), await ticketType.text()).toBe(201);
  const ticketTypeId = (await ticketType.json()).ticket.id as string;

  // A visitor buys one paid ticket through the mock gateway.
  const visitor = await signup(request, "visitor", "visitor");
  const reservation = await request.post("/api/event-ticket-reservations", {
    headers: withToken(visitor.token),
    data: { eventTicketTypeId: ticketTypeId, attendeeName: "E2E Cancel Buyer", attendeeEmail: visitor.email, quantity: 1 },
  });
  expect(reservation.status(), await reservation.text()).toBe(201);
  const order = await request.post("/api/event-ticket-orders", { headers: withToken(visitor.token), data: { reservationId: (await reservation.json()).reservation.id } });
  expect(order.status(), await order.text()).toBe(201);
  const paymentId = (await order.json()).payment.id as string;
  const captured = await request.post(`/api/payments/${paymentId}/mock-complete`, { headers: withToken(visitor.token), data: { outcome: "success" } });
  expect(captured.status(), await captured.text()).toBe(200);

  // --- The dialog states the refund before anything happens ---------------------------------
  await signIn(page, organizer.token);
  await page.goto(`/organizer/events/${eventId}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel event and refund…" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(`Cancel “${title}”?`);
  await expect(dialog).toContainText("1 paid order will be refunded in full: ₹599 in total");
  await expect(dialog).toContainText("1 ticket holder or registrant gets an in-app message and an email");
  const confirmButton = dialog.getByRole("button", { name: "Cancel event and refund" });
  await expect(confirmButton).toBeDisabled();

  // Backing out changes nothing.
  await dialog.getByRole("button", { name: "Keep event" }).click();
  expect((await (await request.get(`/api/events/${eventId}`, { headers: withToken(organizer.token) })).json()).event.status).toBe("PUBLISHED");

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel event and refund…" }).click();
  await page.getByRole("alertdialog").getByLabel(/Type .* to confirm/).fill(title);
  const cancelled = page.waitForResponse((r) => r.url().endsWith(`/api/events/${eventId}/cancel`) && r.request().method() === "POST");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel event and refund" }).click();
  expect((await cancelled).status()).toBe(202);

  // --- Progress is visible on the hub ---------------------------------------------------------
  const card = page.getByRole("region", { name: "Cancellation refunds" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Refunds requested", { timeout: 20_000 });
  await expect(card).toContainText("Waiting for the payment provider");
  await expect(card).toContainText("₹599");
  await expect(card).toContainText("have been sent an in-app message and an email");
  // It can only be cancelled once.
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Archive" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Cancel event/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The provider confirms the refund; the hub shows it as done.
  const refunds = await request.get(`/api/organizer/payments/${paymentId}/refunds`, { headers: withToken(organizer.token) });
  const refundId = (await refunds.json()).refunds[0].id as string;
  const confirmed = await request.post(`/api/organizer/payments/${paymentId}/refunds/${refundId}/mock-complete`, { headers: withToken(organizer.token), data: { outcome: "success" } });
  expect(confirmed.status(), await confirmed.text()).toBe(200);
  await page.reload();
  await expect(page.getByText("All refunds done")).toBeVisible();
  await expect(page.getByText(/1 order refunded in full: ₹599/)).toBeVisible();
});
