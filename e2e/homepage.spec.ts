import { test, expect, type Page } from "@playwright/test";

const TITLE = "ExhibitTix | Events in India: Tickets, Stalls and Check-in";

const TILES = "What are you in the mood for?";

type Json = Record<string, unknown>;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const event = (n: number, extra: Json = {}): Json => ({
  id: `00000000-0000-4000-8000-0000000000${10 + n}`, title: `Home event ${n}`, description: null, eventType: "CONFERENCE", category: { id: `c${n}`, name: "Music", slug: "music" },
  startDate: `${day(0)}T00:00:00.000Z`, endDate: `${day(6)}T00:00:00.000Z`, venue: "Hall", city: "Surat", coverImageUrl: null, organizer: { id: "o1", name: "Org", slug: "org", logoUrl: null }, exhibition: null,
  ticketSummary: { minPrice: 199, maxPrice: 199, soldOut: false, currency: "INR" }, interestedCount: 0, rating: null, ...extra,
});
const emptySections = { categories: [], days: { city: null, items: [] }, top: { city: null, events: [] }, brands: [], reviews: null };

async function stubHome(page: Page, events: Json[], sections: Json = emptySections) {
  await page.route(/\/api\/public\/events\?/, (route) => route.fulfill({ json: { events, total: events.length, page: 1, pageSize: 50 } }));
  await page.route(/\/api\/public\/home\/sections/, (route) => route.fulfill({ json: sections }));
}

test.describe("Homepage positioning", () => {
  test("presents ExhibitTix as an events and exhibitions platform", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "ExhibitTix: find your next event in India" })).toBeAttached();
    // One "how it works" section, not two overlapping ones.
    await expect(page.getByRole("heading", { name: "Three taps and you're in", exact: true })).toHaveCount(1);
    for (const step of ["Find it", "Book it", "Walk in"]) {
      await expect(page.getByRole("heading", { name: step, exact: true })).toBeVisible();
    }
  });

  test("a section without real content is left out, headings included", async ({ page }) => {
    await stubHome(page, [event(1)]);
    await page.goto("/");
    await expect(page.getByRole("link", { name: /Home event 1/ }).first()).toBeVisible();
    for (const name of [TILES, "Pick a day", /^Top 5/, "Brands you can meet", "Straight from the crowd"]) {
      await expect(page.getByRole("heading", { name })).toHaveCount(0);
    }
  });

  test("every section shows what the server sent, and each tile and day opens that list", async ({ page }) => {
    const events = [1, 2, 3, 4, 5].map((n) => event(n));
    const days = Array.from({ length: 12 }, (_, i) => ({ date: day(i), count: i === 1 ? 0 : 5 - (i % 3) }));
    const quote = (n: number, comment: string) => ({ id: `q${n}`, comment, rating: 5, name: `Riya ${n}`, event: { id: String(events[0].id), title: `Past event ${n}`, coverImageUrl: null, category: null }, next: n === 1 ? { id: String(events[1].id), startDate: events[1].startDate } : null });
    await stubHome(page, [event(1, { ticketSummary: { minPrice: 199, maxPrice: 199, soldOut: false, currency: "INR", fewLeft: 8 } }), ...events.slice(1)], {
      categories: ["Music", "Food", "Tech"].map((name, i) => ({ id: `cat-${i}`, name, slug: name.toLowerCase(), count: i + 1 })),
      days: { city: null, items: days },
      top: { city: "Surat", events: events.map(({ id, title, startDate, endDate, venue, city, coverImageUrl }) => ({ id, title, startDate, endDate, venue, city, coverImageUrl, category: { name: "Music" } })) },
      brands: ["Mitti Ceramics", "Volt Motors", "Chai Theory"].map((name, i) => ({ id: `b${i}`, name, logoUrl: null, line: "Handmade pottery", place: `Hall 1, Stall A${i}`, event: { id: String(events[0].id), title: "Home event 1" } })),
      reviews: { average: 4.7, count: 240, bars: [5, 4, 3, 2, 1].map((stars) => ({ stars, percent: stars === 5 ? 80 : 5 })), quotes: [quote(1, "Loved the food."), quote(2, "Great day out."), quote(3, "Going again.")] },
    });
    await page.goto("/");
    await expect(page.getByText("Only 8 left").first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Music.*1 event/ })).toHaveAttribute("href", /\/events\?.*cat-0/);
    await expect(page.getByRole("button", { name: "Surprise me" }).filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Top 5 in Surat this week" })).toBeVisible();
    await expect(page.getByText("Hall 1, Stall A0")).toBeVisible();
    await expect(page.getByText("Loved the food.")).toBeVisible();
    await expect(page.getByText(/240 visitors/)).toBeVisible();

    await page.getByRole("link", { name: /, 5 events$/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/events\\?.*dateFrom=${day(0)}&dateTo=${day(0)}`));
  });

  test("a chosen city shows its own events first, and says so when it has none", async ({ page }) => {
    const mumbai = event(31, { title: "Mumbai home event", city: "Mumbai" });
    await page.route(/\/api\/public\/events\?/, (route) => {
      const city = new URL(route.request().url()).searchParams.get("city");
      const events = city === "Pune" ? [] : [mumbai];
      return route.fulfill({ json: { events, total: events.length, page: 1, pageSize: 50 } });
    });
    await page.goto("/");
    await page.getByRole("button", { name: /Change location/ }).click();
    await page.getByRole("menuitem", { name: "Mumbai" }).click();
    await expect(page.getByText("In Mumbai.", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: /Change location/ }).click();
    await page.getByRole("menuitem", { name: "Pune" }).click();
    await expect(page.getByText("Nothing in Pune yet. This is what is on in other cities.")).toBeVisible();
  });

  test("the Thursday email asks for one address and says to confirm it", async ({ page }) => {
    let sent: Json | null = null;
    await page.route("**/api/public/weekend-plan", (route) => { sent = route.request().postDataJSON(); return route.fulfill({ status: 202, json: { ok: true } }); });
    await page.goto("/");
    const form = page.locator("section", { has: page.getByRole("heading", { name: "Your weekend plan, every Thursday" }) });
    await form.getByRole("button", { name: "Send me ideas" }).click();
    await expect(form.getByRole("alert")).toHaveText("Enter your email address, like name@example.com.");
    await form.getByLabel("Your email").fill("riya@example.com");
    await form.getByRole("button", { name: "Send me ideas" }).click();
    await expect(form.getByRole("status")).toContainText("Check your inbox");
    expect(sent).toMatchObject({ email: "riya@example.com" });
  });

  test("a stop link that is no good says so and offers a way on", async ({ page }) => {
    await page.goto("/weekend-plan/stop?token=nope");
    await expect(page.getByRole("heading", { level: 1, name: "Stop the weekend plan?" })).toBeVisible();
    await page.getByRole("button", { name: "Stop these emails" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("link", { name: "See what's on" })).toHaveAttribute("href", "/");
  });

  test("one search, in the header like on every page, and the banner close under it", async ({ page }) => {
    await page.goto("/");
    const search = page.locator("header").getByRole("textbox", { name: "Search events" });
    await expect(search).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Search events" })).toHaveCount(1);
    const slider = page.getByRole("region", { name: "Featured events" }).first();
    await expect(slider).toBeVisible();
    await expect(slider.getByRole("textbox")).toHaveCount(0);
    await expect(slider.locator("img").first()).toBeVisible();
    const gap = await page.evaluate(() => document.querySelector("section[aria-label='Featured events']")!.getBoundingClientRect().top - document.querySelector("header")!.getBoundingClientRect().bottom);
    expect(gap).toBeLessThan(32);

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
    await expect(page.getByRole("heading", { name: "Got an event? Fill the hall." })).toBeVisible();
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
    await expect(page.getByRole("heading", { name: "Got an event? Fill the hall." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Learn how it works" })).toHaveAttribute("href", "/how-exhibitions-work");
    const band = page.locator("section", { has: page.getByRole("heading", { name: "Got an event? Fill the hall." }) });
    await expect(band.getByRole("link", { name: "Create Your Exhibition" })).toHaveCount(0);
    // The way to paid placements (homepage banner, featured listing) stays on the page.
    await expect(band.getByRole("link", { name: "Promote your event" })).toHaveAttribute("href", "/organizer/promotions");

    const cta = page.getByRole("link", { name: "Explore for organizers" });
    await expect(cta).toHaveAttribute("href", "/organizers");
    await cta.click();
    await expect(page).toHaveURL(new RegExp("/organizers$"));
    await expect(page).toHaveTitle(/Exhibition Management Software/);
  });

  test("offers a visible path to all events", async ({ page }) => {
    await page.goto("/");
    const link = page.locator("header").getByRole("link", { name: "All events" });
    await expect(link).toHaveAttribute("href", "/events");
    await link.click();
    await expect(page).toHaveURL(new RegExp("/events$"));
    await expect(page.getByRole("heading", { name: "Find events worth attending" })).toBeVisible();
  });
});
