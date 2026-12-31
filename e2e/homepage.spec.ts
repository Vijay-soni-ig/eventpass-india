import { test, expect } from "@playwright/test";

const TITLE = "ExhibitTix | Events in India: Tickets, Stalls and Check-in";

test.describe("Homepage positioning", () => {
  test("presents ExhibitTix as an events and exhibitions platform", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "ExhibitTix: find your next event in India" })).toBeAttached();
    await expect(page.getByRole("heading", { name: "Upcoming events", exact: true })).toBeVisible();
    // One "how it works" section, not two overlapping ones.
    await expect(page.getByRole("heading", { name: "How it works", exact: true })).toHaveCount(1);
    for (const step of ["Find an event", "Book your ticket", "Scan and walk in"]) {
      await expect(page.getByRole("heading", { name: step })).toBeVisible();
    }
    await expect(page.getByRole("heading", { name: "Why ExhibitTix" })).toHaveCount(0);
  });

  test("does not repeat itself: a Most popular rail only with events the first row has not shown, categories only in the header", async ({ page }) => {
    const event = (n: number) => ({ id: `00000000-0000-4000-8000-0000000000${10 + n}`, title: `Home event ${n}`, description: null, eventType: "CONFERENCE", category: { id: `c${n}`, name: `Category ${n}`, slug: `c${n}` }, startDate: "2099-01-10", endDate: "2099-01-10", venue: "Hall", city: "Surat", coverImageUrl: null, organizer: { id: "o1", name: "Org", slug: "org", logoUrl: null }, exhibition: null });
    let popular = [event(1), event(2)];
    await page.route(/\/api\/public\/events\?/, (route) => {
      const events = route.request().url().includes("sort=popular") ? popular : [event(1), event(2)];
      return route.fulfill({ json: { events, total: events.length, page: 1, pageSize: 50 } });
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Upcoming events", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "See all", exact: true }).first()).toBeVisible();
    for (const name of ["Most popular", "Free events", "Browse by category", "Explore by city"]) {
      await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
    }
    popular = [event(3), event(1)];
    await page.reload();
    await expect(page.getByRole("heading", { name: "Most popular", exact: true })).toBeVisible();
  });

  test("a chosen city shows its own events first, and says so when it has none", async ({ page }) => {
    const event = { id: "00000000-0000-4000-8000-000000000031", title: "Mumbai home event", description: null, eventType: "CONFERENCE", category: null, startDate: "2099-01-10", endDate: "2099-01-10", venue: "Hall", city: "Mumbai", coverImageUrl: null, organizer: { id: "o1", name: "Org", slug: "org", logoUrl: null }, exhibition: null };
    await page.route(/\/api\/public\/events\?.*city=Mumbai/, (route) => route.fulfill({ json: { events: [event], total: 1, page: 1, pageSize: 50 } }));
    await page.goto("/");
    await page.getByRole("button", { name: /Change location/ }).click();
    await page.getByRole("menuitem", { name: "Mumbai" }).click();
    await expect(page.getByRole("heading", { name: "Events in Mumbai", exact: true })).toBeVisible();

    await page.route(/\/api\/public\/events\?.*city=Pune/, (route) => route.fulfill({ json: { events: [], total: 0, page: 1, pageSize: 50 } }));
    await page.getByRole("button", { name: /Change location/ }).click();
    await page.getByRole("menuitem", { name: "Pune" }).click();
    await expect(page.getByText("Nothing in Pune yet. This is what is on in other cities.")).toBeVisible();
  });

  test("one search, in the header like on every page, and the banner right under it", async ({ page }) => {
    await page.goto("/");
    const search = page.locator("header").getByRole("textbox", { name: "Search events" });
    await expect(search).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Search events" })).toHaveCount(1);
    const slider = page.getByRole("region", { name: "Featured events" }).first();
    await expect(slider).toBeVisible();
    await expect(slider.getByRole("textbox")).toHaveCount(0);
    await expect(slider.locator("h1, h2, h3, p:not(.sr-only)")).toHaveCount(0);
    await expect(slider.locator("img").first()).toBeVisible();
    const gap = await page.evaluate(() => document.querySelector("section[aria-label='Featured events']")!.getBoundingClientRect().top - document.querySelector("header")!.getBoundingClientRect().bottom);
    expect(gap).toBeLessThan(4);

    await search.fill("expo");
    await page.locator("header").getByRole("button", { name: "Search events", exact: true }).click();
    await expect(page).toHaveURL(/\/events\?q=expo$/);
    await expect(page.getByRole("textbox", { name: "Search events" })).toHaveValue("expo");
  });

  test("on a phone the search and the city are on the page, not inside the menu", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("textbox", { name: "Search events" })).toBeInViewport();
    await expect(page.getByRole("button", { name: /Change location/ })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("opens in light mode even when the visitor's system prefers dark", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "dark" });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Upcoming events", exact: true })).toBeVisible();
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
