import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

const PASSWORD = "DevPassword123!";
const withToken = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const signIn = (page: Page, token: string) => page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);

async function signup(request: APIRequestContext, label: string, userType: "organizer" | "visitor") {
  const email = `e2e-seats-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const response = await request.post("/api/auth/signup", { data: { acceptedTerms: true, email, password: PASSWORD, fullName: `E2E Seats ${label}`, userType } });
  expect(response.status(), `signup failed: ${await response.text()}`).toBe(201);
  const token = (await response.json()).token as string;
  if (userType === "organizer") {
    const profile = await request.put("/api/organizer/profile", {
      headers: withToken(token),
      data: {
        businessType: "Private Limited", address: "12 Ashram Road, Navrangpura, Ahmedabad 380009", city: "Ahmedabad", state: "Gujarat", country: "India",
        description: "E2E organizer for seat selling.", website: "https://example.com", slug: `e2e-seats-${label}-${Date.now()}`, publicProfileEnabled: false,
      },
    });
    expect(profile.status(), `organizer onboarding failed: ${await profile.text()}`).toBe(200);
  }
  return { token, email };
}

/** A one-page seating plan made for this test: a stage and rows of seat numbers, each row named at both ends. */
function seatingPlanPdf(rows: string[], seatsPerRow: number): Buffer {
  const lines = ["BT /F1 22 Tf 370 520 Td (STAGE) Tj ET"];
  rows.forEach((row, r) => {
    const y = 440 - r * 28;
    for (const x of [130, 170 + seatsPerRow * 24]) lines.push(`BT /F1 12 Tf ${x} ${y} Td (${row}) Tj ET`);
    for (let i = 0; i < seatsPerRow; i += 1) lines.push(`BT /F1 9 Tf ${160 + i * 24} ${y} Td (${i + 1}) Tj ET`);
  });
  const content = lines.join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; return at; });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

test.describe("Seat selling on the hall map", () => {
  test("a visitor picks seats on the map, the seats are theirs, and the next visitor sees them taken", async ({ page, request, browser }, testInfo) => {
    test.setTimeout(180_000);
    const organizer = await signup(request, "organizer", "organizer");
    const headers = withToken(organizer.token);

    // The organizer lays out a small hall through the same API the hall editor uses.
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Theatre Night ${Date.now()}`, city: "Ahmedabad", venue: "E2E Auditorium", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    expect(created.status(), await created.text()).toBe(201);
    const eventId = (await created.json()).event.id as string;
    const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "E2E Stalls", price: 0, capacity: 12, maxPerOrder: 4 } });
    expect(ticket.status(), await ticket.text()).toBe(201);
    const ticketId = (await ticket.json()).ticket.id as string;
    const seats = await request.post(`/api/organizer/event-tickets/${ticketId}/seats/generate`, {
      headers,
      data: { section: "Stalls", rows: [{ row: "A", count: 6 }, { row: "B", count: 6 }], layout: { aisleAfter: [3], curve: 40 } },
    });
    expect(seats.status(), await seats.text()).toBe(201);
    const stage = await request.put("/api/organizer/event-tickets/seat-layout", {
      headers,
      data: { eventId, stageLabel: "Main stage", stageX: 300, stageY: 20, stageWidth: 400, stageHeight: 60 },
    });
    expect(stage.status(), await stage.text()).toBe(200);
    const publish = await request.post(`/api/events/${eventId}/publish`, { headers, data: {} });
    expect(publish.status(), await publish.text()).toBe(200);

    // The public map carries the seat places, the aisle and the stage.
    const publicMap = await (await request.get(`/api/public/events/${eventId}/seats`)).json();
    expect(publicMap.seats).toHaveLength(12);
    expect(publicMap.layout.stageLabel).toBe("Main stage");
    expect(publicMap.seats.every((seat: { x: number | null; y: number | null }) => seat.x !== null && seat.y !== null)).toBe(true);

    // --- First visitor: choose two seats on the map -----------------------------------------------
    const first = await signup(request, "visitor-one", "visitor");
    await signIn(page, first.token);
    await page.goto(`/event/${eventId}/tickets`);
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();
    const map = page.getByRole("group", { name: /Hall map/ });
    await expect(map).toBeVisible();
    await expect(map.getByText("Main stage")).toBeVisible();

    await map.getByRole("button", { name: "Stalls, row A, seat 1, available" }).click();
    await map.getByRole("button", { name: "Stalls, row A, seat 2, available" }).click();
    await expect(page.getByText(/2 chosen/)).toBeVisible();
    await expect(map.getByRole("button", { name: "Stalls, row A, seat 1, selected" })).toBeVisible();

    // The same seats are listed in the simple list view, for people who prefer it or use a screen reader.
    await page.getByRole("button", { name: "Use a simple list" }).click();
    await expect(page.getByRole("button", { name: "Stalls, row A, seat 1, selected" })).toBeVisible();
    await page.getByRole("button", { name: "Show the hall map" }).click();

    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Full name").fill("E2E Seat Buyer");
    await page.getByLabel("Email").fill(first.email);
    // On a slow connection the new tickets take a moment: until then the button says it opens the list.
    await page.route("**/api/event-tickets/mine", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    }, { times: 1 });
    await page.getByRole("button", { name: /Continue to payment|Get free ticket/ }).click();
    await expect(page.getByRole("heading", { name: /tickets? confirmed/i })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("link", { name: "Go to My tickets" })).toBeVisible();
    // Two seats, two tickets: each has its own code and link, and the ticket itself names the seat.
    await expect(page.getByRole("img", { name: /^QR code for / })).toHaveCount(2);
    await page.getByRole("link", { name: "Open ticket 1 of 2" }).click();
    await expect(page.getByText(/Seat: Stalls, row A, seat [12]/)).toBeVisible({ timeout: 15_000 });

    // The server now holds those seats for this buyer.
    await expect.poll(async () => {
      const after = await (await request.get(`/api/public/events/${eventId}/seats`)).json();
      return (after.seats as Array<{ row: string; number: string; state: string }>).filter((seat) => seat.state === "taken").map((seat) => `${seat.row}${seat.number}`).sort();
    }, { timeout: 10_000 }).toEqual(["A1", "A2"]);

    // --- Second visitor sees them taken and cannot choose them -----------------------------------
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const second = await signup(request, "visitor-two", "visitor");
      const other = await context.newPage();
      await signIn(other, second.token);
      await other.goto(`/event/${eventId}/tickets`);
      const otherMap = other.getByRole("group", { name: /Hall map/ });
      await expect(otherMap).toBeVisible();
      const taken = otherMap.getByRole("button", { name: "Stalls, row A, seat 1, taken" });
      await expect(taken).toBeVisible();
      // A forced click scrolls only once, and Firefox does not scroll to a part of a drawing.
      await otherMap.scrollIntoViewIfNeeded();
      await taken.click({ force: true });
      await expect(other.getByText(/0 chosen/)).toBeVisible();

      // Seats side by side: the best free pair is found for them.
      await other.getByRole("button", { name: "2 seats", exact: true }).click();
      await expect(other.getByText(/2 chosen/)).toBeVisible();
    } finally {
      await context.close();
    }
  });
  test("an organizer sees the hall on the editor map and takes a seat off sale", async ({ page, request }) => {
    test.setTimeout(120_000);
    const organizer = await signup(request, "editor", "organizer");
    const headers = withToken(organizer.token);
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Hall Editor ${Date.now()}`, city: "Ahmedabad", venue: "E2E Auditorium", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    expect(created.status(), await created.text()).toBe(201);
    const eventId = (await created.json()).event.id as string;
    const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "E2E Balcony", price: 0, capacity: 6, maxPerOrder: 4 } });
    expect(ticket.status(), await ticket.text()).toBe(201);
    const ticketId = (await ticket.json()).ticket.id as string;
    const seats = await request.post(`/api/organizer/event-tickets/${ticketId}/seats/generate`, { headers, data: { section: "Balcony", rows: [{ row: "A", count: 6 }] } });
    expect(seats.status(), await seats.text()).toBe(201);

    await signIn(page, organizer.token);
    await page.goto(`/organizer/events/${eventId}/tickets`);
    const editor = page.getByRole("group", { name: "Hall map editor" });
    await expect(editor).toBeVisible();
    await expect(page.getByText(/6 seats: 6 free, 0 sold or held, 0 off sale/)).toBeVisible();

    await editor.getByRole("button", { name: "E2E Balcony, Balcony, row A, seat 3, on sale" }).click();
    await expect(page.getByText(/6 seats: 5 free, 0 sold or held, 1 off sale/)).toBeVisible();
    await expect(editor.getByRole("button", { name: "E2E Balcony, Balcony, row A, seat 3, off sale" })).toBeVisible();

    // The seat is no longer offered to visitors (the event is still a draft, so ask the organizer's own map).
    const map = await (await request.get(`/api/organizer/event-tickets/seat-map?eventId=${eventId}`, { headers })).json();
    expect((map.seats as Array<{ number: string; state: string }>).find((seat) => seat.number === "3")?.state).toBe("blocked");

    // Put it back with a second click.
    await editor.getByRole("button", { name: "E2E Balcony, Balcony, row A, seat 3, off sale" }).click();
    await expect(page.getByText(/6 seats: 6 free, 0 sold or held, 0 off sale/)).toBeVisible();
  });
  test("choosing a wheelchair seat takes its companion seat too, and a companion seat can't be chosen alone", async ({ page, request }) => {
    test.setTimeout(120_000);
    const organizer = await signup(request, "companion-org", "organizer");
    const headers = withToken(organizer.token);
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Companion ${Date.now()}`, city: "Ahmedabad", venue: "E2E Auditorium", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    expect(created.status(), await created.text()).toBe(201);
    const eventId = (await created.json()).event.id as string;
    const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "E2E Circle", price: 0, capacity: 8, maxPerOrder: 4 } });
    expect(ticket.status(), await ticket.text()).toBe(201);
    const ticketId = (await ticket.json()).ticket.id as string;
    const seats = await request.post(`/api/organizer/event-tickets/${ticketId}/seats/generate`, {
      headers, data: { section: "Circle", rows: [{ row: "A", count: 8 }], accessibleSeatsPerRow: 1, companionSeats: true },
    });
    expect(seats.status(), await seats.text()).toBe(201);
    const publish = await request.post(`/api/events/${eventId}/publish`, { headers, data: {} });
    expect(publish.status(), await publish.text()).toBe(200);

    const visitor = await signup(request, "companion-visitor", "visitor");
    await signIn(page, visitor.token);
    await page.goto(`/event/${eventId}/tickets`);
    const map = page.getByRole("group", { name: /Hall map/ });
    await expect(map).toBeVisible();

    // The companion seat on its own is refused with a reason.
    await map.getByRole("button", { name: "Circle, row A, seat 2, companion seat, available" }).click();
    await expect(page.getByText(/wheelchair seat first/i)).toBeVisible();
    await expect(page.getByText(/0 chosen/)).toBeVisible();

    // The wheelchair seat brings its companion along.
    await map.getByRole("button", { name: "Circle, row A, seat 1, accessible, available" }).click();
    await expect(page.getByText(/2 chosen/)).toBeVisible();
    await expect(page.getByText(/also added the companion seat/i)).toBeVisible();

    // "Seats side by side" never hands the reserved pair to an ordinary group.
    await page.getByRole("button", { name: "Clear my seats" }).click();
    await page.getByRole("button", { name: "2 seats", exact: true }).click();
    await expect(page.getByText(/2 chosen/)).toBeVisible();
    await expect(map.getByRole("button", { name: "Circle, row A, seat 1, accessible, available" })).toBeVisible();
    await expect(map.getByRole("button", { name: /seat 3, selected|seat 4, selected|seat 5, selected|seat 6, selected|seat 7, selected|seat 8, selected/ })).toHaveCount(2);
  });

  test("how many seats first, price on the section, Filling fast and the sticky pay bar on a phone", async ({ page, request, browser }, testInfo) => {
    test.setTimeout(180_000);
    const organizer = await signup(request, "bms-org", "organizer");
    const headers = withToken(organizer.token);
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Cinema Night ${Date.now()}`, city: "Ahmedabad", venue: "E2E Hall", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    expect(created.status(), await created.text()).toBe(201);
    const eventId = (await created.json()).event.id as string;
    const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "E2E Gold", price: 0, capacity: 6, maxPerOrder: 4, lowStockPercent: 50 } });
    expect(ticket.status(), await ticket.text()).toBe(201);
    const ticketBody = (await ticket.json()).ticket as { id: string; lowStockPercent: number };
    expect(ticketBody.lowStockPercent).toBe(50);
    const seats = await request.post(`/api/organizer/event-tickets/${ticketBody.id}/seats/generate`, { headers, data: { section: "Gold", rows: [{ row: "A", count: 6 }] } });
    expect(seats.status(), await seats.text()).toBe(201);
    expect((await request.post(`/api/events/${eventId}/publish`, { headers, data: {} })).status()).toBe(200);

    // The organizer's threshold is validated on the server.
    const tooHigh = await request.patch(`/api/organizer/event-tickets/${ticketBody.id}`, { headers, data: { lowStockPercent: 80 } });
    expect(tooHigh.status()).toBe(400);

    // Nothing is sold yet, so no Filling fast label.
    const before = await (await request.get(`/api/public/events/${eventId}/tickets`)).json();
    expect(before.ticketTypes[0].lowStock).toBe(false);

    // First visitor: asks for 4 seats and the best four side by side are picked.
    const first = await signup(request, "bms-one", "visitor");
    await signIn(page, first.token);
    await page.goto(`/event/${eventId}/tickets`);
    await expect(page.getByText("E2E Gold", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "4 seats", exact: true }).click();
    await expect(page.getByText(/4 chosen/)).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Full name").fill("E2E Cinema Buyer");
    await page.getByLabel("Email").fill(first.email);
    await page.getByRole("button", { name: /Continue to payment|Get free ticket/ }).click();
    await expect(page.getByRole("heading", { name: /tickets? confirmed/i })).toBeVisible({ timeout: 30_000 });

    // Two of six are left, which is under the organizer's 50 percent.
    await expect.poll(async () => (await (await request.get(`/api/public/events/${eventId}/tickets`)).json()).ticketTypes[0].lowStock, { timeout: 10_000 }).toBe(true);

    // Second visitor on a phone sees the label and the sticky bar with the total.
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width: 390, height: 844 } });
    try {
      const second = await signup(request, "bms-two", "visitor");
      const phone = await context.newPage();
      await signIn(phone, second.token);
      await phone.goto(`/event/${eventId}/tickets`);
      await expect(phone.getByText("Filling fast").first()).toBeVisible();
      await phone.getByRole("button", { name: "2 seats", exact: true }).click();
      // The two seats left are at opposite ends of the row, so no pair can be found and the visitor is told so.
      await expect(phone.getByText(/No 2 seats side by side are free/)).toBeVisible();
      await phone.getByRole("button", { name: "1 seat", exact: true }).click();
      await expect(phone.getByText(/1 chosen/)).toBeVisible();
      const bar = phone.getByRole("region", { name: "Your order" });
      await expect(bar).toBeVisible();
      await expect(bar.getByText("1 ticket", { exact: true })).toBeVisible();
      await expect(bar.getByText("Free")).toBeVisible();
      await bar.getByRole("button", { name: "Continue" }).click();
      await expect(phone.getByRole("heading", { name: "Your details" })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("one map for every price: a buyer looks from the event page, mixes prices, and is told at once when a seat is taken", async ({ page, request }) => {
    test.setTimeout(180_000);
    const organizer = await signup(request, "prices-org", "organizer");
    const headers = withToken(organizer.token);
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Two Prices ${Date.now()}`, city: "Ahmedabad", venue: "E2E Theatre", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    const eventId = (await created.json()).event.id as string;
    for (const [name, row] of [["E2E Front", "A"], ["E2E Back", "B"]]) {
      const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name, price: 0, capacity: 6, maxPerOrder: 4 } });
      const ticketId = (await ticket.json()).ticket.id as string;
      const seats = await request.post(`/api/organizer/event-tickets/${ticketId}/seats/generate`, { headers, data: { section: name === "E2E Front" ? "Stalls" : "Circle", rows: [{ row, count: 6 }], layout: {} } });
      expect(seats.status(), await seats.text()).toBe(201);
    }
    const layout = await request.put("/api/organizer/event-tickets/seat-layout", { headers, data: { eventId, seatViewEnabled: true, stageWidthMetres: 10 } });
    expect(layout.status(), await layout.text()).toBe(200);
    expect((await request.post(`/api/events/${eventId}/publish`, { headers, data: {} })).status()).toBe(200);

    // --- The event page shows the hall, the prices and the view from a section, before signing in to buy ---
    const buyer = await signup(request, "prices-buyer", "visitor");
    await signIn(page, buyer.token);
    await page.goto(`/event/${eventId}`);
    const hall = page.getByRole("group", { name: /Hall and prices/ });
    await expect(hall).toBeVisible();
    await expect(hall.getByText("Stalls · Free")).toBeVisible();
    await page.getByRole("button", { name: "See the view from E2E Back" }).click();
    const view = page.getByRole("dialog", { name: /View from Circle, row B, seat/ });
    await expect(view.getByText("Row B is the only row of Circle.")).toBeVisible();
    await view.getByRole("button", { name: "Choose this seat, Free" }).click();

    // --- The seat is already chosen at checkout, on one map with the other price ---------------------
    await expect(page).toHaveURL(/tickets\?seats=/);
    const map = page.getByRole("group", { name: /Hall map/ });
    await expect(page.getByText(/1 chosen, 12 free/)).toBeVisible();
    await expect(map.getByRole("button", { name: /^Circle, row B, seat \d, selected, E2E Back, Free$/ })).toHaveCount(1);
    await map.getByRole("button", { name: "Stalls, row A, seat 1, available, E2E Front, Free" }).click();
    await expect(page.getByText(/2 chosen/)).toBeVisible();

    // One price alone on the map: seats of the other can't be pressed until it is shown again.
    const front = page.getByRole("button", { name: /^E2E Front/ });
    await front.click();
    await expect(map.getByRole("button", { name: "Circle, row B, seat 1, available" })).toHaveAttribute("aria-disabled", "true");
    await front.click();
    await expect(map.getByRole("button", { name: "Circle, row B, seat 1, available" })).not.toHaveAttribute("aria-disabled", "true");

    // The Tab key stops once at the map; the arrow keys go along the row.
    await expect(map.locator('[tabindex="0"]')).toHaveCount(1);
    await map.getByRole("button", { name: "Stalls, row A, seat 1, selected" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(map.getByRole("button", { name: "Stalls, row A, seat 2, available" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/3 chosen/)).toBeVisible();
    await page.getByRole("button", { name: "Take off Stalls, row A, seat 2" }).click();
    await expect(page.getByText(/2 chosen/)).toBeVisible();

    // A tap can show the view instead, also from a seat that isn't chosen, and the seat can be taken from there.
    await page.getByRole("radio", { name: "Look at the view" }).click();
    await map.getByRole("button", { name: "Stalls, row A, seat 6, available" }).click();
    await page.getByRole("dialog", { name: "View from Stalls, row A, seat 6" }).getByRole("button", { name: "Choose this seat, Free" }).click();
    await expect(page.getByText(/3 chosen/)).toBeVisible();
    await page.getByRole("radio", { name: "Choose seats" }).click();

    // --- Another buyer takes one of them -------------------------------------------------------------
    const rival = await signup(request, "prices-rival", "visitor");
    const take = async (section: string, number: string) => {
      const { seats } = (await (await request.get(`/api/public/events/${eventId}/seats`)).json()) as { seats: Array<{ id: string; ticketTypeId: string; section: string; number: string }> };
      const seat = seats.find((candidate) => candidate.section === section && candidate.number === number)!;
      const bought = await request.post("/api/event-ticket-orders/checkout", {
        headers: { ...withToken(rival.token), "Idempotency-Key": crypto.randomUUID() },
        data: { lines: [{ eventTicketTypeId: seat.ticketTypeId, quantity: 1, seatIds: [seat.id] }], attendeeName: "E2E Rival", attendeeEmail: rival.email },
      });
      expect(bought.status(), await bought.text()).toBe(201);
    };
    await take("Stalls", "1");
    const picker = page.getByRole("region", { name: "Choose your seats" });
    await expect(picker.getByText("Seat Stalls A1 was just taken by someone else.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/2 chosen/)).toBeVisible();
    await expect(map.getByRole("button", { name: "Stalls, row A, seat 1, taken" })).toBeVisible();

    // The same on the next step: nothing is paid for before the buyer has said what to do.
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Full name").fill("E2E Two Prices Buyer");
    await page.getByLabel("Email").fill(buyer.email);
    const pay = page.getByRole("button", { name: /Continue to payment|Get free ticket/ });
    await expect(pay).toBeEnabled();
    await take("Stalls", "6");
    await expect(page.getByText("Your order now has 1 ticket.")).toBeVisible({ timeout: 15_000 });
    await expect(pay).toBeDisabled();
    await page.getByRole("button", { name: "Go on with 1" }).click();
    await pay.click();
    await expect(page.getByRole("heading", { name: /tickets? confirmed/i })).toBeVisible({ timeout: 30_000 });
    // Their own seat is taken now, which is no news to them.
    await page.waitForTimeout(5000);
    await expect(page.getByText(/just taken by someone else/)).toHaveCount(0);
  });

  test("a hall is saved from one event and used in the next, and the ticket shows its holder where the seat is", async ({ page, request, browser }, testInfo) => {
    test.setTimeout(180_000);
    const organizer = await signup(request, "hall-keeper", "organizer");
    const headers = withToken(organizer.token);
    const makeEvent = async (title: string) => {
      const created = await request.post("/api/events", {
        headers, data: { eventType: "CONFERENCE", title: `${title} ${Date.now()}`, city: "Ahmedabad", venue: "E2E Auditorium", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
      });
      expect(created.status(), await created.text()).toBe(201);
      return (await created.json()).event.id as string;
    };
    const first = await makeEvent("E2E First Night");
    for (const [name, section, rows] of [["Gold", "Stalls", "ABC"], ["Silver", "Circle", "D"]]) {
      const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId: first, name, price: 0, capacity: 10, maxPerOrder: 4 } });
      expect(ticket.status(), await ticket.text()).toBe(201);
      const seats = await request.post(`/api/organizer/event-tickets/${(await ticket.json()).ticket.id}/seats/generate`, { headers, data: { section, rows: [...rows].map((row) => ({ row, count: 8 })) } });
      expect(seats.status(), await seats.text()).toBe(201);
    }

    await signIn(page, organizer.token);
    await page.goto(`/organizer/events/${first}/tickets`);
    await page.getByRole("button", { name: "Save this hall" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Save hall" }).click();
    await expect(dialog.getByText("Give the hall a name, for example Town Hall.")).toBeVisible();
    await dialog.getByLabel("Name of the hall").fill("E2E Auditorium");
    await dialog.getByRole("button", { name: "Save hall" }).click();
    await expect(page.getByText("E2E Auditorium is saved.")).toBeVisible();

    // The first event is over (a free organizer has one event at a time). Its hall can still be kept.
    expect((await request.post(`/api/events/${first}/publish`, { headers, data: {} })).status()).toBe(200);
    const cancel = await request.post(`/api/events/${first}/cancel`, { headers, data: { reason: "The first night is over" } });
    expect(cancel.ok(), await cancel.text()).toBe(true);
    await page.reload();
    await expect(page.getByRole("region", { name: "Keep the hall" }).getByRole("button", { name: "Save this hall" })).toBeVisible();

    // The next event has no tickets yet; the hall brings them.
    const second = await makeEvent("E2E Second Night");
    await page.goto(`/organizer/events/${second}/tickets`);
    await page.getByRole("button", { name: "Choose a hall" }).click();
    await expect(dialog.getByRole("img", { name: /E2E Auditorium: 32 seats/ })).toBeVisible();
    const gold = dialog.getByRole("group", { name: "Gold" });
    await gold.getByLabel("Ticket name").fill("Front seats");
    await gold.getByLabel("Price (₹)").fill("");
    await dialog.getByRole("button", { name: "Add this hall to the event" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(/Give Front seats a price/);
    await gold.getByLabel("Price (₹)").fill("0");
    await dialog.getByLabel("Ticket for Silver").selectOption({ label: "Leave this part out" });
    await dialog.getByRole("button", { name: "Add this hall to the event" }).click();
    await expect(page.getByText("E2E Auditorium is in this event: 24 seats.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Front seats" })).toBeVisible();
    await expect(page.getByText(/^24 seats: 24 free/)).toBeVisible();
    await testInfo.attach("hall-used-again", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    // A visitor books two seats of the new event and finds them on the ticket.
    const publish = await request.post(`/api/events/${second}/publish`, { headers, data: {} });
    expect(publish.status(), await publish.text()).toBe(200);
    const { seats } = await (await request.get(`/api/public/events/${second}/seats`)).json() as { seats: Array<{ id: string; ticketTypeId: string; row: string; number: string }> };
    const pair = ["2", "3"].map((number) => seats.find((seat) => seat.row === "B" && seat.number === number)!);
    const visitor = await signup(request, "hall-visitor", "visitor");
    const order = await request.post("/api/event-ticket-orders/checkout", {
      headers: { ...withToken(visitor.token), "Idempotency-Key": crypto.randomUUID() },
      data: { attendeeName: "E2E Hall Visitor", attendeeEmail: visitor.email, lines: [{ eventTicketTypeId: pair[0].ticketTypeId, quantity: 2, seatIds: pair.map((seat) => seat.id) }] },
    });
    expect(order.ok(), await order.text()).toBe(true);
    const mine = (await (await request.get(`/api/event-tickets/mine?eventId=${second}`, { headers: withToken(visitor.token) })).json()).tickets as Array<{ id: string; seatLabel: string }>;
    const ticketId = mine.find((ticket) => ticket.seatLabel === "Stalls, row B, seat 2")!.id;
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const phone = await context.newPage();
      await signIn(phone, visitor.token);
      await phone.goto(`/my-tickets/event/${ticketId}`);
      const find = phone.getByRole("region", { name: "Find your seat" });
      await expect(find.getByRole("img", { name: "Map of the hall with Stalls, row B, seat 2 marked." })).toBeVisible();
      await expect(find.getByText("Row B is the 2nd row of Stalls, counted from the stage.")).toBeVisible();
      await expect(find.getByText("Seat 2 is the 2nd seat from the left when you face the stage.")).toBeVisible();
      await expect(find.getByText("Your other seat in this booking")).toBeVisible();
      await find.getByRole("radio", { name: "Around my seat" }).click();
      await expect(find.getByRole("img", { name: "The seats around Stalls, row B, seat 2." }).getByText("B2", { exact: true })).toBeVisible();
      expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await testInfo.attach("find-your-seat", { body: await find.screenshot(), contentType: "image/png" });
    } finally {
      await context.close();
    }
  });

  test("an organizer sets a refund cutoff on the event and it is saved", async ({ page, request }) => {
    test.setTimeout(120_000);
    const organizer = await signup(request, "cutoff-org", "organizer");
    const headers = withToken(organizer.token);
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Cutoff ${Date.now()}`, city: "Ahmedabad", venue: "E2E Auditorium", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    expect(created.status(), await created.text()).toBe(201);
    const eventId = (await created.json()).event.id as string;

    await signIn(page, organizer.token);
    await page.goto(`/organizer/events/${eventId}/edit`);
    const field = page.getByLabel("Stop refund requests before the event (hours)");
    await expect(field).toBeVisible();
    await field.fill("48");
    await page.getByRole("button", { name: /Save draft|Save changes/ }).first().click();
    await expect.poll(async () => ((await (await request.get(`/api/events/${eventId}`, { headers })).json()).event.refundCutoffHours as number | null), { timeout: 15_000 }).toBe(48);
    await page.goto(`/organizer/events/${eventId}/edit`);
    await expect(page.getByLabel("Stop refund requests before the event (hours)")).toHaveValue("48");
  });

  test("an organizer lays the hall over its seating plan, and a visitor sees the view from the seat but never the plan", async ({ page, request, browser }, testInfo) => {
    test.setTimeout(180_000);
    const organizer = await signup(request, "plan-org", "organizer");
    const headers = withToken(organizer.token);
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Seat View ${Date.now()}`, city: "Ahmedabad", venue: "E2E Theatre", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    expect(created.status(), await created.text()).toBe(201);
    const eventId = (await created.json()).event.id as string;
    const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "E2E Circle", price: 0, capacity: 12, maxPerOrder: 4 } });
    expect(ticket.status(), await ticket.text()).toBe(201);
    const ticketId = (await ticket.json()).ticket.id as string;
    const seats = await request.post(`/api/organizer/event-tickets/${ticketId}/seats/generate`, { headers, data: { section: "Balcony", rows: [{ row: "A", count: 6 }, { row: "B", count: 6 }] } });
    expect(seats.status(), await seats.text()).toBe(201);
    expect((await request.post(`/api/events/${eventId}/publish`, { headers, data: {} })).status()).toBe(200);
    const hall = async () => (await (await request.get(`/api/organizer/event-tickets/seat-map?eventId=${eventId}`, { headers })).json()) as {
      layout: { stageX: number; seatViewEnabled: boolean; stageWidthMetres: number | null; sectionHeights: Record<string, { floor: number }>; plan: { url: string; aspect: number } | null };
    };

    // --- Organizer: plan under the seats, exact steps, a limited seat, heights, switch on ------------
    await signIn(page, organizer.token);
    await page.goto(`/organizer/events/${eventId}/tickets`);
    const editor = page.getByRole("group", { name: "Hall map editor" });
    await expect(editor).toBeVisible();
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 300;
      canvas.height = 200;
      canvas.getContext("2d")!.fillRect(20, 20, 100, 40);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const file = page.getByLabel("Seating plan file");
    await file.setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
    await expect(page.getByText("That file isn't a picture we can read.")).toBeVisible();
    await file.setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await expect(page.getByText("The plan is now under your seats.")).toBeVisible();
    await expect(editor.locator("image")).toHaveCount(1);
    expect((await hall()).layout.plan?.aspect).toBe(1.5);

    const before = (await hall()).layout.stageX;
    await page.getByRole("button", { name: "Move the stage right" }).click();
    await expect.poll(async () => (await hall()).layout.stageX).toBe(before + 10);

    await page.getByRole("radio", { name: "Mark a limited view" }).click();
    await editor.getByRole("button", { name: "E2E Circle, Balcony, row B, seat 1, on sale" }).click();
    await expect(editor.getByRole("button", { name: "E2E Circle, Balcony, row B, seat 1, on sale, limited view" })).toBeVisible();

    const stageWidth = page.getByLabel("Stage width (metres), if you know it");
    await stageWidth.fill("wide");
    await page.getByRole("button", { name: "Save heights" }).click();
    await expect(page.getByText("Stage width must be a number from 2 to 100.")).toBeVisible();
    await stageWidth.fill("12");
    await page.getByRole("switch", { name: "Show buyers the view from their seat" }).click();
    await expect(page.getByText("Buyers can now see the view from their seat.")).toBeVisible();
    const saved = (await hall()).layout;
    expect(saved.seatViewEnabled).toBe(true);
    expect(saved.stageWidthMetres).toBe(12);
    expect(saved.sectionHeights.Balcony.floor).toBe(4);

    // The organizer's drawing stays with the organizer.
    const publicMap = await (await request.get(`/api/public/events/${eventId}/seats`)).text();
    expect(publicMap).not.toContain("seating-plans");

    // --- Visitor: told about the limited seat, and looks from it before paying ----------------------
    const visitor = await signup(request, "plan-visitor", "visitor");
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const buyer = await context.newPage();
      await signIn(buyer, visitor.token);
      await buyer.goto(`/event/${eventId}/tickets`);
      const map = buyer.getByRole("group", { name: /Hall map/ });
      await expect(map).toBeVisible();
      await expect(buyer.getByRole("button", { name: /See the view/ })).toHaveCount(0);
      await map.getByRole("button", { name: "Balcony, row B, seat 1, limited view, available" }).click();
      await expect(buyer.getByText(/Limited view of the stage from Balcony B1/)).toBeVisible();
      const open = buyer.getByRole("button", { name: "See the view from this seat" });
      await open.focus();
      await buyer.keyboard.press("Enter");
      const dialog = buyer.getByRole("dialog", { name: "View from Balcony, row B, seat 1" });
      await expect(dialog).toBeVisible();
      // The view in words is there with or without 3D graphics.
      await expect(dialog.getByText("Row 2 of 2 in Balcony, counted from the stage.")).toBeVisible();
      await expect(dialog.getByText(/m from the stage\.$/)).toBeVisible();
      await expect(dialog.getByText("The organizer marked this seat as having a limited view.")).toBeVisible();
      await buyer.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(open).toBeFocused();
    } finally {
      await context.close();
    }
  });

  test("an organizer has the seats read from a plan, adds a pillar and a photo, and the visitor sees both from the seat", async ({ page, request, browser }, testInfo) => {
    test.setTimeout(180_000);
    const organizer = await signup(request, "read-plan", "organizer");
    const headers = withToken(organizer.token);
    const created = await request.post("/api/events", {
      headers,
      data: { eventType: "CONFERENCE", title: `E2E Read Plan ${Date.now()}`, city: "Ahmedabad", venue: "E2E Playhouse", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" },
    });
    const eventId = (await created.json()).event.id as string;
    const ticket = await request.post("/api/organizer/event-tickets", { headers, data: { eventId, name: "E2E Seat", price: 0, capacity: 10, maxPerOrder: 4 } });
    expect(ticket.status(), await ticket.text()).toBe(201);
    const hall = async () => (await request.get(`/api/organizer/event-tickets/seat-map?eventId=${eventId}`, { headers })).json();

    await signIn(page, organizer.token);
    await page.goto(`/organizer/events/${eventId}/tickets`);
    const open = page.getByRole("button", { name: "Read the seats from a plan" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Read the seats from a plan" });

    // A file without seats is told, and another one can be chosen.
    const file = dialog.getByLabel("Seating plan to read");
    await file.setInputFiles({ name: "letter.pdf", mimeType: "application/pdf", buffer: seatingPlanPdf([], 0) });
    // The first file also loads the PDF reader, which takes WebKit on a busy test machine more than 5 s.
    await expect(dialog.getByRole("alert")).toContainText("We couldn't find rows of seats on this plan", { timeout: 30_000 });
    await file.setInputFiles({ name: "hall.pdf", mimeType: "application/pdf", buffer: seatingPlanPdf(["A", "B", "C", "D", "E"], 20) });
    await expect(dialog.getByText("We found 100 seats in 5 rows.")).toBeVisible();
    expect((await hall()).seats, "nothing is made before the organizer says so").toHaveLength(0);

    // Correct it: the hall has no row E, and row D has one seat fewer. A name used twice is stopped.
    await dialog.getByText("5 rows", { exact: true }).click();
    await dialog.getByRole("checkbox", { name: /Choose row E/ }).check();
    await dialog.getByRole("button", { name: "Leave out the chosen rows" }).click();
    await dialog.getByRole("checkbox", { name: /Choose row D/ }).check();
    await dialog.getByRole("button", { name: "Take one off at the right end" }).click();
    await dialog.getByRole("textbox", { name: /Name of row B/ }).fill("A");
    await expect(dialog.getByText(/Seat A\d+ is there twice/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Make 79 seats" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Undo" }).click();
    await dialog.getByRole("textbox", { name: "Section name" }).fill("Stalls");
    await dialog.getByRole("button", { name: "Make 79 seats" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/^79 seats: 79 free/)).toBeVisible();
    await expect.poll(async () => (await hall()).layout.plan?.x).toBe(0);
    const made = await hall();
    expect(new Set(made.seats.map((seat: { row: string }) => seat.row))).toEqual(new Set(["A", "B", "C", "D"]));
    expect(made.seats.every((seat: { section: string; x: number | null }) => seat.section === "Stalls" && seat.x !== null)).toBe(true);
    expect(made.layout.stageY).toBeLessThan(Math.min(...made.seats.map((seat: { y: number }) => seat.y)));

    // A pillar hides the stage from some seats; the organizer is told which.
    await page.getByRole("button", { name: "Add a pillar" }).click();
    await page.getByRole("button", { name: /Mark (them|it) as a limited view/ }).click();
    await expect(page.getByText("Every seat that loses sight of the stage is marked as a limited view.")).toBeVisible();
    const limited = (await hall()).seats.filter((seat: { limitedView: boolean }) => seat.limitedView);
    expect(limited.length).toBeGreaterThan(0);
    expect(limited.length).toBeLessThan(79);

    // A real photo, taken from row A.
    await page.getByLabel("Row", { exact: true }).selectOption("A");
    await page.getByLabel("Photo from a seat").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: await page.screenshot() });
    await expect(page.getByRole("img", { name: "The stage from Stalls, row A" })).toBeVisible();

    // Before the view is switched on, buyers get neither.
    await request.post(`/api/events/${eventId}/publish`, { headers, data: {} });
    const publicHall = async () => (await (await request.get(`/api/public/events/${eventId}/seats`)).json()).layout;
    expect([(await publicHall()).obstacles, (await publicHall()).photos]).toEqual([[], []]);
    await page.getByRole("switch", { name: "Show buyers the view from their seat" }).click();
    await expect(page.getByText("Buyers can now see the view from their seat.")).toBeVisible();
    expect((await publicHall()).obstacles).toHaveLength(1);

    const visitor = await signup(request, "read-plan-visitor", "visitor");
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width: 390, height: 844 } });
    try {
      const buyer = await context.newPage();
      await signIn(buyer, visitor.token);
      await buyer.goto(`/event/${eventId}/tickets`);
      const seat = limited[0] as { row: string; number: string };
      await buyer.getByRole("button", { name: `Stalls, row ${seat.row}, seat ${seat.number}, limited view, available` }).click();
      await buyer.getByRole("button", { name: "See the view from this seat" }).click();
      const view = buyer.getByRole("dialog", { name: `View from Stalls, row ${seat.row}, seat ${seat.number}` });
      await expect(view.getByText(/A pillar hides/)).toBeVisible();
      // Without 3D graphics the photo is there at once.
      const photo = view.getByRole("radio", { name: "Real photo" });
      if (await photo.count()) await photo.click();
      await expect(view.getByRole("img", { name: "The stage, photographed from Stalls, row A" })).toBeVisible();
      await expect(view.getByText(seat.row === "A" ? /taken from your row/ : /taken from row A in Stalls/)).toBeVisible();
      expect(await buyer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally {
      await context.close();
    }
  });
});
