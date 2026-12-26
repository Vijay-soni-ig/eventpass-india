import { test, expect } from "@playwright/test";

// "Find organizers": visitors search organizers, narrow by city, and sort or filter by how people rated their events.
const organizer = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, slug: id, name, logoUrl: null, description: null, city: "Pune", state: null, country: "India", kycStatus: "verified",
  createdAt: "2026-01-01T00:00:00.000Z", _count: { follows: 120, events: 3 }, rating: null, ...extra,
});

test("lists organizers with their rating, and sends search, sort and Rated 4+ to the API", async ({ page }) => {
  const asked: string[] = [];
  await page.route("**/api/public/discover?*", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        type: "organizers",
        items: [
          organizer("pune-makers", "Pune Makers", { rating: { average: 4.7, count: 230, events: 4 } }),
          organizer("new-crew", "New Crew", { _count: { follows: 1, events: 1 } }),
        ],
        total: 2, page: 1, pageSize: 24,
      }),
    });
  });
  await page.goto("/find-organizers");
  await expect(page.getByRole("heading", { level: 1, name: "Find event organizers" })).toBeVisible();
  await expect(page.getByText("2 organizers")).toBeVisible();
  const cards = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2 }) });
  await expect(cards).toHaveCount(2);
  await expect(cards.first().getByTestId("organizer-card-rating")).toContainText("4.7");
  await expect(cards.nth(1).getByTestId("organizer-card-rating")).toHaveCount(0);
  await expect(cards.first().getByRole("link")).toHaveAttribute("href", "/organizers/pune-makers");

  await page.getByLabel("Search organizers").fill("makers");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/q=makers/);

  await page.getByRole("button", { name: "Rated 4+", exact: true }).click();
  await expect(page.getByRole("button", { name: "Rated 4+", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("combobox", { name: "Sort by" }).click();
  await page.getByRole("option", { name: "Top rated" }).click();
  await expect(page).toHaveURL(/sort=rating/);
  await expect.poll(() => asked.some((search) => search.includes("type=organizers") && search.includes("sort=rating") && search.includes("rated=4") && search.includes("q=makers"))).toBe(true);
  await expect(page.getByRole("button", { name: "Remove filter Rated 4+" })).toBeVisible();
});

test("the city filter lists organizer cities, including ones with no upcoming events", async ({ page }) => {
  await page.route("**/api/public/event-cities", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ cities: [{ city: "Pune", count: 3 }] }) }));
  await page.route("**/api/public/organizer-cities", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ cities: [{ city: "Nagpur", count: 1 }, { city: "Pune", count: 4 }] }) }));
  const asked: string[] = [];
  await page.route("**/api/public/discover?*", (route) => {
    asked.push(new URL(route.request().url()).search);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ type: "organizers", items: [organizer("vidarbha-events", "Vidarbha Events", { city: "Nagpur", _count: { follows: 2, events: 0 } })], total: 1, page: 1, pageSize: 24 }) });
  });
  await page.goto("/find-organizers");
  await page.getByRole("combobox", { name: /city/i }).click();
  await page.getByRole("option", { name: "Nagpur" }).click();
  await expect(page).toHaveURL(/city=Nagpur/);
  await expect.poll(() => asked.some((search) => search.includes("city=Nagpur"))).toBe(true);
  await expect(page.getByText("0 upcoming events")).toBeVisible();
});

test("the homepage Popular organizers row links to the directory", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: "See all organizers" });
  // The row only shows when some organizer has events on sale; when it does, it points here.
  if (await link.count()) await expect(link).toHaveAttribute("href", "/find-organizers");
});
