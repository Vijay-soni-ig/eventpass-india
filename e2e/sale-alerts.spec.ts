import { test, expect, type Page } from "@playwright/test";
import { signInAsVisitor } from "./helpers/visitorSession";

const EVENT_ID = "e2e-public-event-001";
const DAY_MS = 24 * 60 * 60 * 1000;

// Puts the seeded event in the "coming soon" stage: nothing on sale yet, a sale date ahead.
async function salesAhead(page: Page) {
  const response = await page.request.get(`/api/public/events/${EVENT_ID}/tickets`);
  expect(response.ok(), await response.text()).toBeTruthy();
  const payload = await response.json();
  payload.ticketTypes = [];
  payload.nextSaleStartsAt = new Date(Date.now() + 5 * DAY_MS).toISOString();
  await page.route(`**/api/public/events/${EVENT_ID}/tickets`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }));
}

test.describe("Notify me when sales open", () => {
  test("a signed-out visitor is sent to sign in and comes back to turn it on", async ({ page }) => {
    await salesAhead(page);
    await page.goto(`/event/${EVENT_ID}`);
    const card = page.getByTestId("event-first-screen-cta");
    await expect(card).toContainText("Sales open");
    await card.getByRole("button", { name: "Notify me when sales open" }).click();
    await expect(page).toHaveURL(/\/auth\?redirect=/);
    expect(decodeURIComponent(page.url())).toContain(`/event/${EVENT_ID}?notify=1`);
  });

  test("back from signing in, the alert is on once and can be turned off", async ({ page }) => {
    await signInAsVisitor(page, "sale-alert");
    await salesAhead(page);
    let on = false;
    let turnedOn = 0;
    await page.route("**/api/event-sale-alerts**", async (route) => {
      const method = route.request().method();
      if (method === "POST") { on = true; turnedOn += 1; return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ on: true }) }); }
      if (method === "DELETE") { on = false; return route.fulfill({ status: 204, body: "" }); }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ on }) });
    });

    await page.goto(`/event/${EVENT_ID}?notify=1`);
    const button = page.getByTestId("event-first-screen-cta").getByTestId("sale-alert-button");
    await expect(button).toHaveText("We'll email you");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page).not.toHaveURL(/notify=1/);
    expect(turnedOn).toBe(1);

    await button.click();
    await expect(button).toHaveText("Notify me when sales open");
    await expect(button).toHaveAttribute("aria-pressed", "false");
  });

  test("on a phone the bottom bar offers it with the sale date", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await salesAhead(page);
    await page.goto(`/event/${EVENT_ID}`);
    const bar = page.getByTestId("event-mobile-bar");
    await expect(bar).toContainText("Sales open");
    await expect(bar.getByRole("button", { name: "Notify me when sales open" })).toBeVisible();
  });
});
