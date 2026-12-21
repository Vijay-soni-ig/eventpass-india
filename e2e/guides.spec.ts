import { test, expect } from "@playwright/test";

test.describe("organizer guides", () => {
  test("the guides list shows an honest empty state while every guide is still a draft", async ({ page }) => {
    await page.goto("/guides");
    await expect(page.getByRole("heading", { name: "Guides for event organizers", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Guides are on the way" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("a draft guide opens by its URL, says it is a draft and is hidden from search engines", async ({ page }) => {
    await page.goto("/guides/how-to-run-a-trade-show-in-india");
    await expect(page.getByRole("heading", { name: /How to run a trade show in India/, level: 1 })).toBeVisible();
    await expect(page.getByText("Draft for review")).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("link", { name: "Create your event" })).toBeVisible();
  });

  test("an unknown guide shows the not found page", async ({ page }) => {
    await page.goto("/guides/does-not-exist");
    await expect(page.getByRole("heading", { name: "404", exact: true })).toBeVisible();
  });
});
