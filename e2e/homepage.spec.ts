import { test, expect } from "@playwright/test";

const TITLE = "ExhibitTix | Events in India: Tickets, Stalls and Check-in";

test.describe("Homepage positioning", () => {
  test("presents ExhibitTix as an events and exhibitions platform", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "ExhibitTix: find your next event in India" })).toBeAttached();
    await expect(page.getByRole("heading", { name: "Most popular", exact: true })).toBeVisible();
    // One "how it works" section, not two overlapping ones.
    await expect(page.getByRole("heading", { name: "How it works", exact: true })).toHaveCount(1);
    for (const step of ["Find an event", "Book your ticket", "Scan and walk in"]) {
      await expect(page.getByRole("heading", { name: step })).toBeVisible();
    }
    await expect(page.getByRole("heading", { name: "Why ExhibitTix" })).toHaveCount(0);
  });

  test("shows a Most popular rail, and a Free events rail only when some event is free", async ({ page }) => {
    await page.route("**/api/public/events?*price=free*", (route) => route.fulfill({ json: { events: [], total: 0, page: 1, pageSize: 8 } }));
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Most popular", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "See all" }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Free events", exact: true })).toHaveCount(0);
  });

  test("one search, first on the page, and under it a banner slider with pictures only", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("searchbox")).toHaveCount(1);
    await expect(page.locator("header").getByRole("textbox", { name: "Search all events" })).toBeHidden();
    const slider = page.getByRole("region", { name: "Featured events" }).first();
    await expect(slider).toBeVisible();
    await expect(slider.getByRole("searchbox")).toHaveCount(0);
    await expect(slider.getByRole("textbox")).toHaveCount(0);
    await expect(slider.locator("h1, h2, h3, p:not(.sr-only)")).toHaveCount(0);
    await expect(slider.locator("img").first()).toBeVisible();
  });

  test("opens in light mode even when the visitor's system prefers dark", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "dark" });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Most popular", exact: true })).toBeVisible();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await context.close();
  });

  test("has its own title, description and canonical", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(TITLE);
    await expect(page.locator('head meta[name="description"]')).toHaveAttribute(
      "content",
      "Discover events across India and book tickets. Organizers manage stalls, exhibitors, ticketing and check-in on one platform.",
    );
    await expect(page.locator('head link[rel="canonical"]')).toHaveCount(1);
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", "https://exhibittix.com/");
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "index,follow");
    await expect(page.locator('head meta[property="og:title"]')).toHaveAttribute("content", TITLE);
  });

  test("the organizer call to action leads to /organizers and keeps the how-it-works link", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Run an Event?" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Learn How It Works" })).toHaveAttribute("href", "/how-exhibitions-work");
    const band = page.locator("section", { has: page.getByRole("heading", { name: "Run an Event?" }) });
    await expect(band.getByRole("link", { name: "Create Your Exhibition" })).toHaveCount(0);
    // The way to paid placements (homepage banner, featured listing) stays on the page.
    await expect(band.getByRole("link", { name: "Promote your event" })).toHaveAttribute("href", "/organizer/promotions");

    const cta = page.getByRole("link", { name: "Explore for Organizers" });
    await expect(cta).toHaveAttribute("href", "/organizers");
    await cta.click();
    await expect(page).toHaveURL(new RegExp("/organizers$"));
    await expect(page).toHaveTitle(/Exhibition Management Software/);
  });

  test("offers a visible path to all events", async ({ page }) => {
    await page.goto("/");
    const link = page.getByRole("link", { name: "See all" }).first();
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/events");
    await link.click();
    await expect(page).toHaveURL(new RegExp("/events$"));
    await expect(page.getByRole("heading", { name: "Find events worth attending" })).toBeVisible();
  });
});
