import { test, expect, type APIRequestContext, type Browser, type Page, type TestInfo } from "@playwright/test";

const PASSWORD = "DevPassword123!";
const withToken = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

async function signup(request: APIRequestContext, name: string, userType: "organizer" | "visitor") {
  const response = await request.post("/api/auth/signup", { data: { acceptedTerms: true, email: `e2e-together-${name.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`, password: PASSWORD, fullName: `${name} Tester`, userType } });
  expect(response.status(), await response.text()).toBe(201);
  const token = (await response.json()).token as string;
  if (userType === "organizer") {
    const profile = await request.put("/api/organizer/profile", {
      headers: withToken(token),
      data: { businessType: "Private Limited", address: "12 Ashram Road, Navrangpura, Ahmedabad 380009", city: "Ahmedabad", state: "Gujarat", country: "India", description: "E2E organizer for seats.", website: "https://example.com", slug: `e2e-together-${Date.now()}`, publicProfileEnabled: false },
    });
    expect(profile.status(), await profile.text()).toBe(200);
  }
  return token;
}

/** A published show with two rows of free seats; gives back the seat ids by name ("A1"). */
async function theatre(request: APIRequestContext) {
  const token = await signup(request, "Owner", "organizer");
  const headers = withToken(token);
  const created = await request.post("/api/events", { headers, data: { eventType: "CONFERENCE", title: `E2E Friends Night ${Date.now()}`, city: "Ahmedabad", venue: "E2E Auditorium", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" } });
  expect(created.status(), await created.text()).toBe(201);
  const eventId = (await created.json()).event.id as string;
  const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "Stalls ticket", price: 0, capacity: 12, maxPerOrder: 6 } });
  expect(ticket.status(), await ticket.text()).toBe(201);
  const typeId = (await ticket.json()).ticket.id as string;
  const made = await request.post(`/api/organizer/event-tickets/${typeId}/seats/generate`, { headers, data: { section: "Stalls", rows: [{ row: "A", count: 6 }, { row: "B", count: 6 }] } });
  expect(made.status(), await made.text()).toBe(201);
  const published = await request.post(`/api/events/${eventId}/publish`, { headers, data: {} });
  expect(published.status(), await published.text()).toBe(200);
  const map = await (await request.get(`/api/public/events/${eventId}/seats`)).json();
  const seat = Object.fromEntries((map.seats as Array<{ id: string; row: string; number: string }>).map((one) => [`${one.row}${one.number}`, one.id]));
  return { token, eventId, typeId, seat };
}

async function open(browser: Browser, testInfo: TestInfo, token: string | null, options: { width?: number } = {}): Promise<Page> {
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width: options.width ?? 1280, height: 800 } });
  const page = await context.newPage();
  if (token) await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
  return page;
}

async function buy(request: APIRequestContext, token: string, typeId: string, seatIds: string[]) {
  const order = await request.post("/api/event-ticket-orders/checkout", { headers: { ...withToken(token), "Idempotency-Key": crypto.randomUUID() }, data: { attendeeName: "Asha Tester", attendeeEmail: "asha@example.com", lines: [{ eventTicketTypeId: typeId, quantity: seatIds.length, seatIds }] } });
  expect(order.status(), await order.text()).toBe(201);
  const { tickets } = await (await request.get("/api/event-tickets/mine", { headers: withToken(token) })).json();
  return tickets as Array<{ id: string; seatLabel: string }>;
}

const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe("Changing your seat and booking with friends", () => {
  test("a visitor changes one seat, then moves the whole booking, on a phone", async ({ browser, request }, testInfo) => {
    test.setTimeout(120_000);
    const { eventId, typeId, seat, token: owner } = await theatre(request);
    const asha = await signup(request, "Asha", "visitor");
    const tickets = await buy(request, asha, typeId, [seat.A1, seat.A2]);
    const first = tickets.find((ticket) => ticket.seatLabel.endsWith("seat 1"))!;

    const page = await open(browser, testInfo, asha, { width: 390 });
    await page.goto(`/my-tickets/event/${first.id}`);
    await page.getByRole("link", { name: "Change my seat" }).click();
    await expect(page.getByRole("heading", { name: "Change your seat" })).toBeVisible();
    await expect(page.getByText("You have Stalls A1 now.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Change my seat" })).toBeDisabled();
    await expect(page.getByRole("main").getByText("₹")).toHaveCount(0);

    // The simple list shows the same seats as large buttons.
    await page.getByRole("button", { name: "Use a simple list" }).click();
    await expect(page.getByRole("button", { name: "Stalls, row A, seat 2, taken" })).toBeDisabled();
    await page.getByRole("button", { name: "Stalls, row B, seat 4, available" }).click();
    const change = page.getByRole("region", { name: "Your change" });
    await expect(change.getByRole("listitem")).toHaveText(/Stalls A1.*Stalls B4/);
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.getByRole("button", { name: "Change my seat" }).click();
    await expect(page.getByText("Your seat is changed.")).toBeVisible();
    await expect(page.getByText("Seat: Stalls, row B, seat 4")).toBeVisible();

    // Now both tickets of the booking together: one tap moves the pair.
    await page.getByRole("link", { name: "Change my seat" }).click();
    await page.getByRole("radio", { name: "Both tickets of this booking" }).check();
    await page.getByRole("button", { name: "Use a simple list" }).click();
    await page.getByRole("button", { name: "Stalls, row A, seat 5, available" }).click();
    await expect(change.getByRole("listitem")).toHaveCount(2);

    // Someone else takes one of them first: nothing is changed, and the visitor is told.
    const state = await (await request.get(`/api/public/events/${eventId}/seats`)).json();
    expect(state.seats.filter((one: { state: string }) => one.state === "taken")).toHaveLength(2);
    const ben = await signup(request, "Ben", "visitor");
    const chosen = await page.getByRole("button", { name: /^Stalls, row A, seat \d, selected/ }).evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")!.replace(/^.*seat (\d).*$/, "$1")));
    expect(chosen).toHaveLength(2);
    await buy(request, ben, typeId, [seat[`A${chosen[0]}`]]);
    await page.getByRole("button", { name: "Change 2 seats" }).click();
    await expect(page.getByText(/taken/).first()).toBeVisible();
    await expect(page.getByText(`Seat Stalls A${chosen[0]} was just taken by someone else.`)).toBeVisible();
    await page.getByRole("button", { name: "Find 2 seats together" }).click();
    await page.getByRole("button", { name: /^Change (2 seats|my seat)$/ }).click();
    await expect(page.getByText("Your seat is changed.")).toBeVisible();

    // The organizer stops seat changes: the button is gone and the ticket says why.
    const off = await request.put("/api/organizer/event-tickets/seat-layout", { headers: withToken(owner), data: { eventId, seatChangesAllowed: false } });
    expect(off.status(), await off.text()).toBe(200);
    await page.reload();
    await expect(page.getByText(/doesn't take seat changes online/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Change my seat" })).toHaveCount(0);
    await page.goto(`/my-tickets/event/${first.id}/seat`);
    await expect(page.getByRole("alert")).toContainText("doesn't take seat changes online");
    await page.context().close();
  });

  test("friends keep seats together, a friend without an account takes one, and the rest goes back on sale", async ({ browser, request }, testInfo) => {
    test.setTimeout(150_000);
    const { eventId, seat } = await theatre(request);
    const asha = await signup(request, "Asha", "visitor");
    const page = await open(browser, testInfo, asha);
    await page.goto(`/event/${eventId}/tickets?seats=${seat.A1},${seat.A2},${seat.A3}`);
    await expect(page.getByText(/3 chosen/)).toBeVisible();
    await page.getByRole("button", { name: "Book with friends" }).click();
    await expect(page.getByRole("heading", { name: "Your seats together" })).toBeVisible();
    await expect(page.getByText(/Once the first of you has paid/)).toBeVisible();
    const link = page.url();
    await expect(page.getByText(link, { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", /wa\.me.*together/);

    // Everyone else sees these seats as taken.
    const stranger = await open(browser, testInfo, await signup(request, "Dev", "visitor"));
    await stranger.goto(`/event/${eventId}/tickets`);
    await stranger.getByRole("button", { name: "Use a simple list" }).click();
    await expect(stranger.getByRole("button", { name: "Stalls, row A, seat 1, taken" })).toBeDisabled();
    await stranger.context().close();

    // A friend on a phone opens the link without an account, takes a seat, and signs up on the way.
    const friend = await open(browser, testInfo, null, { width: 320 });
    await friend.goto(link);
    await expect(friend.getByRole("heading", { name: "Seats together" })).toBeVisible();
    await expect(friend.getByText("Asha")).toHaveCount(0);
    expect(await noSidewaysScroll(friend)).toBe(true);
    await friend.getByRole("link", { name: "Take Stalls A2" }).click();
    await expect(friend.getByRole("dialog", { name: "Log in to buy tickets" })).toBeVisible();
    const chitra = await signup(request, "Chitra", "visitor");
    await friend.addInitScript((value) => localStorage.setItem("eventpass_token", value), chitra);
    await friend.reload();
    await expect(friend.getByText("You're taking a seat your friends keep for you.")).toBeVisible();
    await expect(friend.getByText(/1 chosen/)).toBeVisible();
    await expect(friend.getByRole("button", { name: "Book with friends" })).toHaveCount(0);
    await friend.getByRole("button", { name: "Continue", exact: true }).click();
    await friend.getByRole("button", { name: /Get free ticket/ }).click();
    await expect(friend.getByRole("heading", { name: /tickets? confirmed/i })).toBeVisible({ timeout: 30_000 });
    await friend.getByRole("link", { name: "See your friends' seats" }).click();
    await expect(friend.getByRole("heading", { name: "Sit with Asha" })).toBeVisible();
    await expect(friend.getByText("Yours", { exact: true }).first()).toBeVisible();

    // The starter sees it by itself, by first name, and buys the seat of their own.
    await expect(page.getByText("Chitra has it")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Chitra Tester")).toHaveCount(0);
    await expect(page.getByText(/After that, seats nobody has paid for go on sale/)).toBeVisible();
    // The checkout leads back to the booking.
    await page.goto(`/event/${eventId}/tickets`);
    await page.getByRole("link", { name: "Open your booking with friends" }).click();
    await expect(page.getByRole("heading", { name: "Your seats together" })).toBeVisible();

    // Two seats stay free; the starter gives them back.
    await page.getByRole("button", { name: "Give back the seats nobody took" }).click();
    await page.getByRole("button", { name: "Give them back" }).click();
    await expect(page).toHaveURL(new RegExp(`/event/${eventId}`));
    await friend.reload();
    await expect(friend.getByText(/These seats are no longer kept/)).toBeVisible();
    await expect.poll(async () => (await (await request.get(`/api/public/events/${eventId}/seats`)).json()).seats.filter((one: { state: string }) => one.state === "taken").length).toBe(1);
    await friend.context().close();
    await page.context().close();
  });

  test("the organizer decides what visitors can do with seats", async ({ browser, request }, testInfo) => {
    const { token, eventId, seat } = await theatre(request);
    const page = await open(browser, testInfo, token);
    await page.goto(`/organizer/events/${eventId}/tickets`);
    const friends = page.getByRole("switch", { name: "Visitors can book with friends" });
    await expect(friends).toBeChecked({ timeout: 20_000 });
    await friends.click();
    await expect(friends).not.toBeChecked();
    await page.getByLabel("Seats can be changed").selectOption("24");
    await expect.poll(async () => (await (await request.get(`/api/public/events/${eventId}/seats`)).json()).layout.friendBookingAllowed).toBe(false);
    await page.reload();
    await expect(page.getByLabel("Seats can be changed")).toHaveValue("24", { timeout: 20_000 });
    const visitor = await open(browser, testInfo, await signup(request, "Eva", "visitor"));
    await visitor.goto(`/event/${eventId}/tickets?seats=${seat.A1},${seat.A2}`);
    await expect(visitor.getByText(/2 chosen/)).toBeVisible();
    await expect(visitor.getByRole("button", { name: "Book with friends" })).toHaveCount(0);
    await visitor.context().close();
    await page.context().close();
  });
});
