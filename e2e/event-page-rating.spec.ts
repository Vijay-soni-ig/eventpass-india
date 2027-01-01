import { test, expect, type Page } from "@playwright/test";
import { signInAsVisitor } from "./helpers/visitorSession";

// "How was it?" on the event page: someone who went rates the event there once it is over.
const EVENT_ID = "e2e-public-event-001";
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (offsetDays: number) => new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * DAY_MS).toISOString().slice(0, 10);

async function endedEvent(page: Page) {
  const response = await page.request.get(`/api/public/events/${EVENT_ID}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  const payload = await response.json();
  payload.event.startDate = isoDay(-4);
  payload.event.endDate = isoDay(-3);
  payload.ended = true;
  await page.route(`**/api/public/events/${EVENT_ID}`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }));
}

test.describe("Rate the event on its page", () => {
  test("someone who went rates it, sees the answer, and can change it", async ({ page }) => {
    await signInAsVisitor(page, "event-rating");
    await endedEvent(page);
    let answer: { rating: number; comment: string | null; updatedAt: string } | null = null;
    const saved: unknown[] = [];
    await page.route("**/api/my-event-feedback/**", async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as { rating: number; comment: string | null };
        saved.push(body);
        answer = { ...body, updatedAt: new Date().toISOString() };
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ answer }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ canRate: true, open: true, answer }) });
    });

    await page.goto(`/event/${EVENT_ID}`);
    const card = page.getByTestId("event-rating");
    await expect(card.getByRole("heading", { name: "How was it?" })).toBeVisible();
    await card.getByRole("button", { name: "Send feedback" }).click();
    await expect(card.getByRole("alert")).toHaveText("Choose from 1 to 5 stars.");

    await card.getByRole("radio", { name: /^4 stars/ }).click();
    await card.getByLabel(/Anything to add/).fill("Great talks");
    await card.getByRole("button", { name: "Send feedback" }).click();
    await expect(card.getByRole("heading", { name: "Your rating" })).toBeVisible();
    await expect(card.getByRole("img", { name: "4 out of 5 stars: Very good" })).toBeVisible();
    await expect(card).toContainText("Great talks");
    expect(saved).toEqual([{ rating: 4, comment: "Great talks" }]);

    // Opening the form and leaving it keeps keyboard focus in the card.
    await card.getByRole("button", { name: "Change my answer" }).click();
    await expect(card.getByRole("heading", { name: "How was it?" })).toBeFocused();
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card.getByRole("heading", { name: "Your rating" })).toBeFocused();

    await card.getByRole("button", { name: "Change my answer" }).click();
    const four = card.getByRole("radio", { name: /^4 stars/ });
    await expect(four).toHaveAttribute("aria-checked", "true");
    await four.focus();
    await page.keyboard.press("ArrowRight");
    await expect(card.getByRole("radio", { name: /^5 stars/ })).toBeFocused();
    await expect(card.getByRole("radio", { name: /^5 stars/ })).toHaveAttribute("aria-checked", "true");
    await card.getByRole("button", { name: "Update my answer" }).click();
    await expect(card.getByRole("img", { name: "5 out of 5 stars: Excellent" })).toBeVisible();
  });

  test("nothing to rate for someone who didn't go", async ({ page }) => {
    await signInAsVisitor(page, "event-rating-none");
    await endedEvent(page);
    let asked = 0;
    await page.route("**/api/my-event-feedback/**", (route) => {
      asked += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ canRate: false, open: false, answer: null }) });
    });
    await page.goto(`/event/${EVENT_ID}`);
    await expect(page.getByTestId("event-ended-notice")).toBeVisible();
    await expect.poll(() => asked).toBeGreaterThan(0);
    await expect(page.getByTestId("event-rating")).toHaveCount(0);
  });
});

test("a public rating shows under the title and in the page's structured data", async ({ page }) => {
  const response = await page.request.get(`/api/public/events/${EVENT_ID}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  const payload = await response.json();
  payload.event.rating = { average: 4.6, count: 128 };
  await page.route(`**/api/public/events/${EVENT_ID}`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }));
  await page.goto(`/event/${EVENT_ID}`);
  const summary = page.getByTestId("event-rating-summary");
  await expect(summary).toContainText("4.6");
  await expect(summary).toContainText("128 ratings");
  await expect(summary.getByText("Rated 4.6 out of 5 by 128 people who went")).toBeAttached();
  const structured = JSON.parse(await page.locator('script[data-structured-data="event-details"]').textContent() ?? "{}");
  expect(structured.aggregateRating).toMatchObject({ ratingValue: 4.6, ratingCount: 128 });
});

test("an organizer's profile shows their rating across events, and nothing without one", async ({ page }) => {
  const organizer = {
    id: "o-e2e-rating", name: "Pune Makers", slug: "e2e-pune-makers", description: null, logoUrl: null, coverImageUrl: null, website: null,
    city: "Pune", state: "Maharashtra", country: "India", publicEmail: null, publicPhone: null, kycStatus: "pending", createdAt: "2025-01-01T00:00:00Z",
    socialLinks: [], _count: { follows: 21, events: 4 }, rating: { average: 4.5, count: 340, events: 3 } as null | { average: number; count: number; events: number },
  };
  await page.route("**/api/public/organizers/e2e-pune-makers**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/events")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ events: [], exhibitions: [], total: 0, page: 1, pageSize: 20 }) });
    if (path.endsWith("/gallery")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ organizer }) });
  });

  await page.goto("/organizers/e2e-pune-makers");
  const rating = page.getByTestId("organizer-rating");
  await expect(rating).toContainText("4.5 from 340 ratings across 3 events");
  await expect(rating.getByText("Rated 4.5 out of 5 by 340 people who went to 3 events")).toBeAttached();

  organizer.rating = null;
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Pune Makers" })).toBeVisible();
  await expect(page.getByTestId("organizer-rating")).toHaveCount(0);
});

test("comments the organizer picked show under Reviews, the first one until all are asked for, and the section is absent without any", async ({ page }) => {
  const response = await page.request.get(`/api/public/events/${EVENT_ID}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  const payload = await response.json();
  payload.event.testimonials = [
    { id: "t1", rating: 5, comment: "Loved the workshops.", name: "Asha K.", reply: "Thank you, see you next year!" },
    { id: "t2", rating: 4, comment: "Great talks.", name: null, reply: null },
  ];
  await page.route(`**/api/public/events/${EVENT_ID}`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }));
  await page.goto(`/event/${EVENT_ID}`);
  const section = page.getByTestId("event-testimonials");
  await expect(page.locator("#gallery").getByRole("heading", { name: "Reviews" })).toBeVisible();
  // One comment, and the rest a press away.
  await expect(section.getByRole("listitem")).toHaveCount(1);
  await section.getByRole("button", { name: "See all 2 reviews" }).click();
  await expect(section.getByRole("listitem")).toHaveCount(2);
  await expect(section.getByRole("listitem").first()).toContainText("Loved the workshops.");
  await expect(section.getByRole("listitem").first()).toContainText("Asha K.");
  await expect(section.getByRole("listitem").nth(1)).toContainText("Attendee");
  await expect(section.getByRole("img", { name: "5 out of 5 stars: Excellent" })).toBeVisible();
  // The shown comments are also in the page's search data, as reviews.
  const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents();
  const eventData = jsonLd.map((text) => JSON.parse(text)).find((data) => data["@type"] === "Event" || (Array.isArray(data["@type"]) && data["@type"].includes("Event")));
  expect(eventData?.review?.map((review: { reviewBody: string; author: { name: string } }) => [review.reviewBody, review.author.name])).toEqual([["Loved the workshops.", "Asha K."], ["Great talks.", "Attendee"]]);
  // The organizer's reply sits under its comment only.
  await expect(section.getByTestId("event-testimonial-reply")).toHaveCount(1);
  await expect(section.getByRole("listitem").first().getByTestId("event-testimonial-reply")).toContainText(`Reply from ${payload.event.organizer.name}`);
  await expect(section.getByRole("listitem").first()).toContainText("Thank you, see you next year!");
  // Reporting needs an account: a signed-out visitor is sent to sign in and comes back.
  await section.getByRole("listitem").first().getByRole("button", { name: "Report" }).click();
  await expect(page).toHaveURL(/\/auth\?redirect=/);

  await page.goto(`/event/${EVENT_ID}`);
  payload.event.testimonials = [];
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("event-testimonials")).toHaveCount(0);
});

test("the events list has a Rated 4+ chip and a Top rated order", async ({ page }) => {
  const asked: string[] = [];
  await page.route("**/api/public/events?*", (route) => {
    asked.push(new URL(route.request().url()).search);
    return route.continue();
  });
  await page.goto("/events");
  await page.getByRole("button", { name: "Rated 4+", exact: true }).click();
  await expect(page.getByRole("button", { name: "Rated 4+", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/rated=4/);
  await expect.poll(() => asked.some((search) => search.includes("rated=4"))).toBe(true);
  // The chip itself shows it is on and turns it off; it is not repeated in the active filters.
  await expect(page.getByRole("button", { name: "Remove filter Rated 4+" })).toHaveCount(0);

  await page.getByRole("combobox", { name: "Sort by" }).click();
  await page.getByRole("option", { name: "Top rated" }).click();
  await expect(page).toHaveURL(/sort=rating/);
  await expect.poll(() => asked.some((search) => search.includes("sort=rating") && search.includes("rated=4"))).toBe(true);
});
