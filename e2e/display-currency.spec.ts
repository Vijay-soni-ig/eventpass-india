import { test, expect, type Page } from "@playwright/test";
import { signInAsVisitor } from "./helpers/visitorSession";

const EVENT_ID = "e2e-public-event-001";

// One paid ticket (Rs 1,000) and a fixed live rate (Rs 100 per US dollar) make the maths exact.
async function mockPaidTicketAndRates(page: Page) {
  const response = await page.request.get(`/api/public/events/${EVENT_ID}/tickets`);
  expect(response.ok(), await response.text()).toBeTruthy();
  const payload = await response.json();
  payload.ticketTypes = [{ ...payload.ticketTypes[0], price: 1000, currency: "INR", remaining: 50 }];
  await page.route(`**/api/public/events/${EVENT_ID}/tickets`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }));
  await page.route("**/api/public/exchange-rates", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ base: "INR", asOf: "2026-12-04", source: "live", inrPerUnit: { USD: 100, EUR: 110, GBP: 125, AED: 27, SGD: 75 } }),
    }));
}

test.describe("Approximate prices in other currencies", () => {
  test("picking a currency adds an approximate amount next to the rupee price and remembers it", async ({ page }) => {
    await mockPaidTicketAndRates(page);
    await signInAsVisitor(page, "currency");
    await page.goto(`/event/${EVENT_ID}/tickets`);
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();

    // Rupees only until a currency is chosen.
    await expect(page.getByText("₹1,000").first()).toBeVisible();
    await expect(page.getByTestId("approx-price")).toHaveCount(0);

    const picker = page.getByRole("combobox", { name: "Show approximate prices in" });
    await picker.scrollIntoViewIfNeeded();
    await picker.click();
    await page.getByRole("option", { name: /^USD/ }).click();

    await expect(page.getByTestId("approx-price").first()).toHaveText("≈ $10.00");
    await expect(page.getByText("₹1,000").first()).toBeVisible();
    await expect(page.getByText(/You always pay in ₹ \(INR\)/)).toBeVisible();

    // The choice survives a reload.
    await page.reload();
    await expect(page.getByTestId("approx-price").first()).toHaveText("≈ $10.00");

    // Back to rupees only.
    const reloadedPicker = page.getByRole("combobox", { name: "Show approximate prices in" });
    await reloadedPicker.scrollIntoViewIfNeeded();
    await reloadedPicker.click();
    await page.getByRole("option", { name: /^INR/ }).click();
    await expect(page.getByTestId("approx-price")).toHaveCount(0);
  });

  test("falls back to built-in rates when the live feed is unavailable", async ({ page }) => {
    await mockPaidTicketAndRates(page);
    await page.route("**/api/public/exchange-rates", (route) => route.fulfill({ status: 503, body: "unavailable" }));
    await signInAsVisitor(page, "currency-fallback");
    await page.goto(`/event/${EVENT_ID}/tickets`);
    // Wait for the page to finish loading first: the footer picker is re-created when the tickets arrive.
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();
    await expect(page.getByText("₹1,000").first()).toBeVisible();

    const picker = page.getByRole("combobox", { name: "Show approximate prices in" });
    await picker.scrollIntoViewIfNeeded();
    await picker.click();
    await page.getByRole("option", { name: /^USD/ }).click();

    await expect(page.getByTestId("approx-price").first()).toHaveText(/^≈ \$\d+\.\d{2}$/);
  });
});
