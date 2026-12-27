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
    await page.getByRole("button", { name: /Continue to payment|Get free ticket/ }).click();
    await expect(page.getByRole("heading", { name: /tickets? confirmed/i })).toBeVisible({ timeout: 30_000 });
    // The ticket itself names the seat.
    await page.getByRole("link", { name: "View my ticket" }).click();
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
    await expect(page.getByText("E2E Gold · Free")).toBeVisible();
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
      await bar.getByRole("button", { name: "Review order" }).click();
      await expect(phone.getByRole("heading", { name: "Your details" })).toBeVisible();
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
});
