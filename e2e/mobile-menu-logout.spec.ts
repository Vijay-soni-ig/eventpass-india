import { test, expect } from "@playwright/test";
import { signInAsVisitor } from "./helpers/visitorSession";

// A real phone shows less than a narrowed desktop window (address bar, toolbar), so test a short screen.
test.describe("Phone menu", () => {
  test.use({ viewport: { width: 375, height: 520 } });

  test("signed-in menu scrolls inside the panel and Log out can be reached", async ({ page }) => {
    await signInAsVisitor(page, "phone-menu");
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    const panel = page.getByTestId("mobile-menu-panel");
    await expect(panel).toBeVisible();
    const scrollable = await panel.evaluate((el) => el.scrollHeight > el.clientHeight);
    expect(scrollable).toBe(true);
    const logout = panel.getByRole("button", { name: "Log out" });
    await logout.scrollIntoViewIfNeeded();
    await expect(logout).toBeInViewport();
    await logout.click();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("link", { name: "Log in / Sign up" })).toBeVisible();
  });
});
