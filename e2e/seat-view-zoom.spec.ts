import { expect, test, type APIRequestContext, type Locator } from "@playwright/test";

/**
 * Zooming in the 3D view from a seat: mouse wheel, two fingers, buttons and keys. Runs in Chromium with the rest, and in
 * Firefox and Safari's engine (WebKit) in the "hall-map-browsers" job.
 */
async function hallWithView(request: APIRequestContext): Promise<string> {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const signup = await request.post("/api/auth/signup", { data: { acceptedTerms: true, email: `e2e-zoom-${stamp}@example.com`, password: "DevPassword123!", fullName: "E2E Zoom", userType: "organizer" } });
  expect(signup.status(), await signup.text()).toBe(201);
  const headers = { Authorization: `Bearer ${(await signup.json()).token}`, "Content-Type": "application/json" };
  const send = async (method: "post" | "put", url: string, data: object) => {
    const response = await request[method](url, { headers, data });
    expect(response.ok(), `${url}: ${await response.text()}`).toBe(true);
    return response.json();
  };
  await send("put", "/api/organizer/profile", {
    businessType: "Private Limited", address: "12 Ashram Road, Navrangpura, Ahmedabad 380009", city: "Ahmedabad", state: "Gujarat", country: "India",
    description: "E2E organizer for the view from a seat.", website: "https://example.com", slug: `e2e-zoom-${stamp}`, publicProfileEnabled: false,
  });
  const { event } = await send("post", "/api/events", { eventType: "CONFERENCE", title: `E2E Zoom ${stamp}`, city: "Ahmedabad", venue: "E2E Hall", startDate: "2027-11-10", endDate: "2027-11-11", status: "DRAFT", visibility: "public" });
  const { ticket } = await send("post", "/api/organizer/event-tickets", { eventId: event.id, name: "E2E Seat", price: 0, capacity: 24, maxPerOrder: 4 });
  await send("post", `/api/organizer/event-tickets/${ticket.id}/seats/generate`, { section: "Stalls", rows: ["A", "B", "C"].map((row) => ({ row, count: 8 })), layout: {} });
  await send("put", "/api/organizer/event-tickets/seat-layout", { eventId: event.id, seatViewEnabled: true, stageWidthMetres: 10 });
  await send("post", `/api/events/${event.id}/publish`, {});
  return event.id;
}

/** Two fingers on the picture, going from one distance apart to another, in pixels. */
const pinch = (canvas: Locator, from: number, to: number) => canvas.evaluate((element, [start, end]) => {
  // Made-up fingers can't be captured, and the browser would say so.
  element.setPointerCapture = () => {};
  const { left, top, width, height } = element.getBoundingClientRect();
  const touch = (type: string, id: number, apart: number) => element.dispatchEvent(new PointerEvent(type, {
    pointerId: id, pointerType: "touch", bubbles: true, cancelable: true, clientY: top + height / 2, clientX: left + width / 2 + (id === 1 ? -apart : apart) / 2,
  }));
  for (const id of [1, 2]) touch("pointerdown", id, start);
  for (let step = 1; step <= 10; step += 1) for (const id of [1, 2]) touch("pointermove", id, start + ((end - start) * step) / 10);
  for (const id of [1, 2]) touch("pointerup", id, end);
}, [from, to]);

test("a visitor zooms the view from a seat with the wheel, two fingers, the buttons and the keyboard", async ({ page, request }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(`/event/${await hallWithView(request)}`);
  await page.getByRole("button", { name: /^See the view from/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /View from Stalls/ });
  const canvas = dialog.locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const zoom = dialog.getByRole("status");
  await expect(zoom).toHaveText("As your eyes see it");

  await canvas.hover();
  await page.mouse.wheel(0, -240);
  await expect(zoom).toHaveText(/× closer than from your seat$/);
  for (let i = 0; i < 25; i += 1) await page.mouse.wheel(0, -120);
  await expect(zoom).toHaveText("5.0× closer than from your seat");
  for (let i = 0; i < 25; i += 1) await page.mouse.wheel(0, 120);
  await expect(zoom).toHaveText("As your eyes see it");

  await pinch(canvas, 60, 180);
  await expect(zoom).toHaveText("3.0× closer than from your seat");
  await pinch(canvas, 180, 40);
  await expect(zoom).toHaveText("As your eyes see it");

  await dialog.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom).toHaveText("1.4× closer than from your seat");
  await dialog.getByRole("button", { name: "Zoom out" }).click();
  await expect(zoom).toHaveText("As your eyes see it");

  await dialog.getByRole("group", { name: /View of the stage/ }).focus();
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect(zoom).toHaveText("2.0× closer than from your seat");

  // A larger picture keeps the zoom, and "Face the stage" goes back to the start.
  const before = (await canvas.boundingBox())!.height;
  await dialog.getByRole("button", { name: "Larger picture" }).click();
  await expect.poll(async () => (await canvas.boundingBox())!.height).toBeGreaterThan(before);
  await expect(zoom).toHaveText("2.0× closer than from your seat");
  await dialog.getByRole("button", { name: "Smaller picture" }).click();
  await dialog.getByRole("button", { name: "Face the stage" }).click();
  await expect(zoom).toHaveText("As your eyes see it");
  expect(problems).toEqual([]);
});
