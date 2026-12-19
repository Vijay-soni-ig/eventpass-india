import { test, expect } from "@playwright/test";

test.describe("Header category strip", () => {
  test("every public page has one tap to a filtered list", async ({ page }) => {
    await page.goto("/about");
    const strip = page.getByRole("navigation", { name: "Browse events by category" });
    await expect(strip.getByRole("link", { name: "Free" })).toBeVisible();
    await strip.getByRole("link", { name: "Free" }).click();
    await expect(page).toHaveURL(/\/events\?price=free$/);
    await expect(strip.getByRole("link", { name: "Free" })).toHaveAttribute("aria-current", "page");

    await strip.getByRole("link", { name: "This weekend" }).click();
    await expect(page).toHaveURL(/\/events\?dateFrom=\d{4}-\d{2}-\d{2}&dateTo=\d{4}-\d{2}-\d{2}$/);
  });

  test("sign-in shows no category strip", async ({ page }) => {
    await page.goto("/auth");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Browse events by category" })).toHaveCount(0);
  });

  test("Pricing and For organizers live in the top bar, not the main header", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    await expect(page.locator("header").getByRole("link", { name: "Pricing", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Pricing", exact: true }).first()).toHaveAttribute("href", "/pricing");
    await expect(page.getByRole("link", { name: "For organizers" }).first()).toHaveAttribute("href", "/organizers");
  });
});
