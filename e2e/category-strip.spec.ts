import { test, expect } from "@playwright/test";

test.describe("Header event links", () => {
  test("every public page has one tap to a filtered list", async ({ page }) => {
    await page.goto("/about");
    const strip = page.getByRole("navigation", { name: "Browse events" });
    // Categories are the tiles on the home page and a filter on the events page, so the header has only these three.
    await expect(strip.getByRole("link").filter({ hasNotText: /Pricing|organizers|List your event/ })).toHaveText(["All events", "This weekend", "Free"]);
    await strip.getByRole("link", { name: "Free" }).click();
    await expect(page).toHaveURL(/\/events\?price=free$/);
    await expect(strip.getByRole("link", { name: "Free" })).toHaveAttribute("aria-current", "page");

    await strip.getByRole("link", { name: "This weekend" }).click();
    await expect(page).toHaveURL(/\/events\?dateFrom=\d{4}-\d{2}-\d{2}&dateTo=\d{4}-\d{2}-\d{2}$/);
  });

  test("sign-in shows no event links", async ({ page }) => {
    await page.goto("/auth");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Browse events" })).toHaveCount(0);
  });

  test("Pricing and For organizers sit beside them on a wide screen", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await expect(page.locator("header").getByRole("link", { name: "Pricing", exact: true })).toHaveAttribute("href", "/pricing");
    await expect(page.locator("header").getByRole("link", { name: "For organizers" })).toHaveAttribute("href", "/organizers");
  });
});
