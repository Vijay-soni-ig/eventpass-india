import { test, expect, type Page } from "@playwright/test";

// The event page below its banner: what comes first, what is folded, and that it fits a phone.
const EVENT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001";
const EXHIBITION_ID = "seed-exhibition-1";
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (offsetDays: number) => new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * DAY_MS).toISOString().slice(0, 10);
const long = "A long text about the event that goes on for a while. ".repeat(20).trim();
const PRODUCTS = ["Solar panels", "LED lighting", "Pumps"];

interface Options { photos?: number; exhibitors?: number; bare?: boolean; live?: boolean }

/** The seeded exhibition, filled as an organizer would fill it. */
async function openEvent(page: Page, { photos = 3, exhibitors = 14, bare = false, live = false }: Options = {}) {
  const start = live ? isoDay(-1) : isoDay(40);
  const end = live ? isoDay(2) : isoDay(42);
  const edit = async (url: string, change: (body: Record<string, never>) => void) => {
    const response = await page.request.get(url);
    expect(response.ok(), await response.text()).toBeTruthy();
    const body = await response.json();
    change(body);
    await page.route((address) => address.pathname === url, (route) => route.fulfill({ json: body }));
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await edit(`/api/public/events/${EVENT_ID}`, ({ event }: any) => {
    Object.assign(event, { startDate: start, endDate: end, startTime: "00:00", endTime: "23:59", description: bare ? null : long, ...(bare ? {} : { ageLimit: 12, refundPolicy: "Full refund until the day before.", terms: "Bring a photo ID.", transitInfo: "Five minutes from the metro." }) });
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await edit(`/api/public/exhibitions/${EXHIBITION_ID}`, ({ exhibition }: any) => {
    const entry = (id: string, date: string, startTime: string, endTime: string, title: string) => ({ id, date: `${date}T00:00:00.000Z`, startTime, endTime, title, description: null, sortOrder: 0 });
    Object.assign(exhibition, {
      startDate: start, endDate: end,
      media: Array.from({ length: photos }, (_, i) => ({ id: `photo-${i}`, imageUrl: "/icon-192.png", altText: `Photo ${i + 1}`, caption: null, sortOrder: i })),
      schedules: bare ? [] : [-1, 0, 1, 2, 40].map((day) => entry(`all-${day}`, isoDay(day), "00:00", "23:59", "Machines running")),
      highlights: bare ? [] : [{ id: "h1", title: "Live demos", description: "All day", icon: null, sortOrder: 0 }],
      faqs: bare ? [] : ["wifi", "food", "parking", "children", "photos"].map((word, i) => ({ id: word, question: `Is there anything on ${word}?`, answer: `All about ${word}.`, sortOrder: i })),
    });
  });
  const everyone = Array.from({ length: exhibitors }, (_, i) => ({
    id: `p-${i}`, boothNumber: `B-${i + 1}`, stalls: [],
    business: { id: `b-${i}`, companyName: `Company ${String(i + 1).padStart(2, "0")}`, businessType: null, logoUrl: null, kycStatus: "pending", products: PRODUCTS[i % 3], hasPage: false },
  }));
  await page.route((address) => address.pathname === `/api/public/exhibitions/${EXHIBITION_ID}/exhibitors`, (route) => {
    const word = (new URL(route.request().url()).searchParams.get("search") ?? new URL(route.request().url()).searchParams.get("q") ?? "").toLowerCase();
    const found = everyone.filter(({ business }) => `${business.companyName} ${business.products}`.toLowerCase().includes(word));
    return route.fulfill({ json: { exhibitors: found, total: found.length, page: 1, pageSize: 24, products: exhibitors > 12 ? PRODUCTS : [] } });
  });
  await page.goto(`/event/${EVENT_ID}`);
  await expect(page.locator("#tickets").getByRole("heading", { name: "Tickets" })).toBeVisible();
}

const sidewaysBy = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const photos of [1, 5, 12]) {
  test(`fits a small phone with ${photos} photo${photos === 1 ? "" : "s"}, and every tab is in view`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openEvent(page, { photos });
    const gallery = page.locator("#gallery");
    await gallery.scrollIntoViewIfNeeded();
    await expect(gallery.getByRole("button")).toHaveCount(Math.min(photos, 3));
    expect(await sidewaysBy(page)).toBeLessThanOrEqual(0);

    const tabs = page.getByRole("navigation", { name: "Event sections" }).getByRole("link");
    await expect(tabs).toHaveText(["Tickets", "About", "Exhibitors", "Schedule", "Venue"]);
    for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });
  });
}

test("tickets come first, each tab leads to a section of the same name, and only one filled button shows", async ({ page }) => {
  await openEvent(page);
  await expect(page.locator("main h2").first()).toHaveText("Tickets");
  for (const tab of await page.getByRole("navigation", { name: "Event sections" }).getByRole("link").all()) {
    const target = await tab.getAttribute("href");
    await expect(page.locator(target!).getByRole("heading", { name: (await tab.textContent())!, exact: true })).toHaveCount(1);
  }
  await expect(page.locator("main .bg-primary:is(a, button)").filter({ visible: true })).toHaveCount(1);

  // Adding a ticket: "Add" becomes a counter, and the way on is the one filled button.
  const tickets = page.locator("#tickets");
  await tickets.getByRole("button", { name: "Add" }).first().click();
  await expect(tickets.getByRole("button", { name: "Fewer tickets" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue to checkout" }).filter({ visible: true })).toHaveCount(1);
  await tickets.getByRole("button", { name: "Fewer tickets" }).click();
  await expect(tickets.getByRole("button", { name: "Fewer tickets" })).toHaveCount(0);
});

test("long parts are folded and open with a press: about, exhibitors by product, questions", async ({ page }) => {
  await openEvent(page);
  const about = page.locator("#overview");
  await about.getByRole("button", { name: "Read more" }).click();
  await expect(about.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");

  const exhibitors = page.locator("#exhibitors");
  await expect(exhibitors.getByText(/^Company \d\d$/)).toHaveCount(6);
  await exhibitors.getByRole("button", { name: "Solar panels", exact: true }).click();
  await expect(exhibitors.getByText(/^Company \d\d$/)).toHaveCount(5);
  await expect(exhibitors.getByRole("button", { name: "Solar panels", exact: true })).toHaveAttribute("aria-pressed", "true");
  await exhibitors.getByRole("button", { name: "Solar panels", exact: true }).click();
  await exhibitors.getByRole("button", { name: "See all 14 exhibitors" }).click();
  await expect(exhibitors.getByText(/^Company \d\d$/)).toHaveCount(14);

  const know = page.locator("#good-to-know");
  await expect(know.getByText("12 and over")).toBeVisible();
  await expect(know.getByRole("button", { name: "Terms", exact: true })).toHaveCount(0);
  await know.getByRole("button", { name: /^See all/ }).click();
  await know.getByRole("button", { name: "Terms", exact: true }).click();
  await expect(know.getByText("Bring a photo ID.")).toBeVisible();
});

test("a small exhibitor list has no product filter", async ({ page }) => {
  await openEvent(page, { exhibitors: 5 });
  const exhibitors = page.locator("#exhibitors");
  await expect(exhibitors.getByText(/^Company \d\d$/)).toHaveCount(5);
  await expect(exhibitors.getByRole("button", { name: "Solar panels", exact: true })).toHaveCount(0);
  await expect(exhibitors.getByRole("button", { name: /^See all/ })).toHaveCount(0);
});

test("while the event is on, the page says what is on now, and the exhibitors come right after the tickets", async ({ page }) => {
  await openEvent(page, { live: true });
  await expect(page.getByTestId("event-now")).toContainText("Machines running");
  await expect(page.getByRole("navigation", { name: "Event sections" }).getByRole("link")).toHaveText(["Tickets", "Exhibitors", "Schedule", "About"]);
});

test("an event with next to nothing filled in shows no empty sections", async ({ page }) => {
  await openEvent(page, { bare: true, photos: 0, exhibitors: 0 });
  for (const name of ["About", "Exhibitors", "Photos", "Reviews", "Good to know"]) await expect(page.locator("main").getByRole("heading", { name, exact: true })).toHaveCount(0);
});

test("on a computer the booking card stays in view, with nothing showing around it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openEvent(page);
  const card = page.getByTestId("event-first-screen-cta");
  await page.locator("#schedule").evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(card).toBeInViewport({ ratio: 1 });
  // Whatever is drawn at the card's own middle belongs to the card.
  await expect.poll(() => card.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  })).toBe(true);
});

test("on a phone the last links of the footer stay clear of the bar at the bottom", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await openEvent(page);
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  const bar = page.getByTestId("event-mobile-bar");
  await expect(bar).toBeVisible();
  const last = page.locator("footer").getByRole("button", { name: "Cookie settings" });
  await expect(last).toBeInViewport({ ratio: 1 });
  expect((await last.boundingBox())!.y + (await last.boundingBox())!.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
});
