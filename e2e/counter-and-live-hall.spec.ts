import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

const PASSWORD = "DevPassword123!";
const withToken = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const signIn = (page: Page, token: string) => page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);

async function organizer(request: APIRequestContext) {
  const email = `e2e-counter-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const response = await request.post("/api/auth/signup", { data: { acceptedTerms: true, email, password: PASSWORD, fullName: "E2E Counter Owner", userType: "organizer" } });
  expect(response.status(), `signup failed: ${await response.text()}`).toBe(201);
  const token = (await response.json()).token as string;
  const profile = await request.put("/api/organizer/profile", {
    headers: withToken(token),
    data: {
      businessType: "Private Limited", address: "12 Ashram Road, Navrangpura, Ahmedabad 380009", city: "Ahmedabad", state: "Gujarat", country: "India",
      description: "E2E organizer for counter sales.", website: "https://example.com", slug: `e2e-counter-${Date.now()}`, publicProfileEnabled: false,
    },
  });
  expect(profile.status(), `organizer onboarding failed: ${await profile.text()}`).toBe(200);
  return token;
}

/** Today in India: the buyer is checked in, and nobody gets in before the first day. */
const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

test("a seat sold for cash is gone online, can be undone, and fills up in the live hall when its buyer comes in", async ({ page, request, browser }, testInfo) => {
  test.setTimeout(180_000);
  const token = await organizer(request);
  const headers = withToken(token);
  const created = await request.post("/api/events", {
    headers,
    data: { eventType: "CONFERENCE", title: `E2E Counter Night ${Date.now()}`, city: "Ahmedabad", venue: "E2E Auditorium", startDate: today, endDate: today, status: "DRAFT", visibility: "public" },
  });
  expect(created.status(), await created.text()).toBe(201);
  const eventId = (await created.json()).event.id as string;
  const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "E2E Stalls", price: 0, capacity: 12, maxPerOrder: 4 } });
  expect(ticket.status(), await ticket.text()).toBe(201);
  const ticketId = (await ticket.json()).ticket.id as string;
  const seats = await request.post(`/api/organizer/event-tickets/${ticketId}/seats/generate`, { headers, data: { section: "Stalls", rows: [{ row: "A", count: 6 }, { row: "B", count: 6 }] } });
  expect(seats.status(), await seats.text()).toBe(201);
  const publish = await request.post(`/api/events/${eventId}/publish`, { headers, data: {} });
  expect(publish.status(), await publish.text()).toBe(200);
  const doors = await request.put(`/api/events/${eventId}/modules/CHECK_IN`, { headers, data: { enabled: true } });
  expect(doors.ok(), await doors.text()).toBe(true);
  const takenOnline = async () => ((await (await request.get(`/api/public/events/${eventId}/seats`)).json()).seats as Array<{ row: string; number: string; state: string }>)
    .filter((seat) => seat.state === "taken").map((seat) => `${seat.row}${seat.number}`).sort();

  // --- Selling two seats for cash: one by its name, one on the map ---------------------------------
  await signIn(page, token);
  await page.goto(`/organizer/counter?eventId=${eventId}`);
  await expect(page.getByRole("heading", { name: "Sell at the counter" })).toBeVisible();
  const map = page.getByRole("group", { name: /^Hall map/ });
  await expect(map).toBeVisible();
  await page.getByLabel("Seat by name").fill("a1");
  await page.getByLabel("Seat by name").press("Enter");
  // Enter adds the seat; it must never make the sale.
  await expect(page.getByRole("heading", { name: "1 ticket", exact: true })).toBeVisible();
  await map.getByRole("button", { name: /^Stalls, row A, seat 2,/ }).click();
  await expect(page.getByRole("heading", { name: "2 tickets", exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "Paid here" }).click();
  await page.getByLabel("Price of one E2E Stalls ticket").fill("250");
  await page.getByLabel("Name (optional)").fill("Walk In Buyer");
  await page.getByRole("button", { name: /^Sell 2 for ₹500/ }).click();
  await expect(page.getByRole("heading", { name: "2 tickets are ready" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("img", { name: /^QR code of ticket/ })).toHaveCount(2);
  await expect.poll(takenOnline, { timeout: 10_000 }).toEqual(["A1", "A2"]);

  // --- One of them is undone, and the seat is for sale again ----------------------------------------
  await page.getByRole("button", { name: /^Undo this ticket, Stalls, row A, seat 2/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Undo ticket" }).click();
  await expect(page.getByText("Undone. Give ₹250 back to the buyer.")).toBeVisible();
  await expect.poll(takenOnline, { timeout: 10_000 }).toEqual(["A1"]);

  // --- A seat for a sponsor -------------------------------------------------------------------------
  await page.getByRole("button", { name: "Start a new sale" }).click();
  await page.getByLabel("Seat by name").fill("B3");
  await page.getByRole("button", { name: "Add seat" }).click();
  await page.getByRole("radio", { name: "Guest ticket" }).click();
  await page.getByLabel("Name (optional)").fill("Sponsor Guest");
  await page.getByRole("button", { name: "Give 1 guest ticket" }).click();
  await expect(page.getByRole("heading", { name: "The ticket is ready" })).toBeVisible({ timeout: 20_000 });

  // --- The book says what is in the cash box --------------------------------------------------------
  await page.getByRole("tab", { name: "Sales so far" }).click();
  await expect(page.getByRole("row", { name: /Walk In Buyer/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Sponsor Guest/ })).toBeVisible();
  await expect(page.getByText(/₹250 given back/).first()).toBeVisible();

  // --- Show day: one phone lets the buyer in, another screen sees the seat fill up ------------------
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  try {
    const screen = await context.newPage();
    await signIn(screen, token);
    await screen.goto(`/organizer/checkin/hall?eventId=${eventId}`);
    const hall = screen.getByRole("group", { name: /^Live hall map/ });
    await expect(hall.getByRole("button", { name: "Stalls, row A, seat 1, not here yet" })).toBeVisible();
    await expect(hall.getByRole("button", { name: "Stalls, row A, seat 2, not sold" })).toBeVisible();
    await expect(screen.getByRole("region", { name: "Arrivals" })).toContainText("0 of 2 arrived");

    // By keyboard: closing the seat's window goes back to the seat, not to the top of the page.
    const waiting = hall.getByRole("button", { name: "Stalls, row A, seat 1, not here yet" });
    await waiting.focus();
    await screen.keyboard.press("Enter");
    await expect(screen.getByRole("dialog").getByText("Walk In Buyer").first()).toBeVisible();
    await screen.keyboard.press("Escape");
    await expect(screen.getByRole("dialog")).toHaveCount(0);
    await expect(waiting).toBeFocused();

    await page.goto(`/organizer/checkin/hall?eventId=${eventId}`);
    await page.getByLabel("Who has a seat?").fill("A1");
    await page.getByLabel("Who has a seat?").press("Enter");
    await page.getByRole("button", { name: "Check in Walk In Buyer" }).click();
    await expect(page.getByRole("region", { name: "Arrivals" })).toContainText("1 of 2 arrived");

    await expect(hall.getByRole("button", { name: "Stalls, row A, seat 1, arrived" })).toBeVisible({ timeout: 15_000 });
    await expect(screen.getByRole("region", { name: "Arrivals" })).toContainText("1 of 2 arrived");
  } finally {
    await context.close();
  }
});
