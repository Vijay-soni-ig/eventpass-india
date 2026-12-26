import { test, expect, type Page } from "@playwright/test";

// The organizer's Feedback page: "How it changed" shows the average by day, by ticket type and for each date of a repeat.
const EVENT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001";
// Operations can view feedback; its own login keeps the owner's per-user limits for the rest of the suite.
const EMAIL = "org1.ops@eventpass.test";
const PASSWORD = "DevPassword123!";

async function login(page: Page) {
  const response = await page.request.post("/api/auth/login", { data: { email: EMAIL, password: PASSWORD } });
  expect(response.ok()).toBeTruthy();
  const payload = await response.json();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
}

const overview = (trend: Record<string, unknown>) => ({
  enabled: true, ratingPublic: false, publicRatingMin: 5,
  requestAt: "2026-12-11T04:30:00.000Z", requestSent: { at: "2026-12-11T04:30:00.000Z", recipients: 40 },
  reminderAt: "2026-12-14T04:30:00.000Z", reminderSent: null,
  summary: { count: 6, average: 4, distribution: [0, 1, 1, 1, 3] },
  responses: [{ id: "f1", rating: 5, comment: "Great", featured: false, name: "Asha Kulkarni", createdAt: "2026-12-11T06:00:00.000Z", updatedAt: "2026-12-11T06:00:00.000Z", reply: null, removed: false, openReports: 0 }],
  featuredMax: 6, replyMax: 500,
  trend,
});

test("How it changed shows the average by day, ticket type and each date of the repeat", async ({ page }) => {
  await login(page);
  await page.route(`**/api/organizer/event-feedback?eventId=${EVENT_ID}`, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(overview({
      overTime: [{ day: "2026-12-11", count: 4, average: 4.5 }, { day: "2026-12-12", count: 2, average: 3 }],
      byTicketType: [{ id: "t1", name: "General", count: 4, average: 3.8 }, { id: "t2", name: "VIP", count: 2, average: 4.5 }],
      noTicket: 1,
      seriesDates: [
        { eventId: "11111111-1111-4111-8111-111111111111", title: "Meetup", startDate: "2026-11-10T00:00:00.000Z", count: 8, average: 3.4, current: false },
        { eventId: EVENT_ID, title: "Meetup", startDate: "2026-12-10T00:00:00.000Z", count: 6, average: 4, current: true },
        { eventId: "22222222-2222-4222-8222-222222222222", title: "Meetup", startDate: "2027-01-10T00:00:00.000Z", count: 0, average: null, current: false },
      ],
    })),
  }));
  await page.goto(`/organizer/events/${EVENT_ID}/feedback`);
  const card = page.getByTestId("feedback-trend");
  await expect(card.getByRole("heading", { name: "How it changed" })).toBeVisible();

  const byDay = card.getByRole("table", { name: "Average rating by the day answers came in" });
  await expect(byDay.getByRole("row")).toHaveCount(3);
  await expect(byDay.getByRole("row").nth(1)).toContainText("4.5");
  await expect(card.locator(".recharts-line")).toHaveCount(1);

  const types = card.getByRole("region", { name: "By ticket type" });
  await expect(types.getByRole("listitem")).toHaveCount(2);
  await expect(types.getByRole("listitem").first()).toContainText("General");
  await expect(types.getByRole("listitem").first()).toContainText("3.8 out of 5 from 4 answers");
  await expect(types.getByText("1 answer is from people without a ticket, such as exhibitor staff.")).toBeVisible();

  const dates = card.getByRole("region", { name: "Each date of this event" });
  await expect(dates.getByRole("listitem")).toHaveCount(3);
  await expect(dates.getByRole("link").first()).toHaveAttribute("href", "/organizer/events/11111111-1111-4111-8111-111111111111/feedback");
  await expect(dates.getByText("(this date)")).toBeVisible();
  await expect(dates.getByText("No answers yet")).toBeVisible();
});

test("How it changed stays hidden while there is only one day, one ticket type and no repeat", async ({ page }) => {
  await login(page);
  await page.route(`**/api/organizer/event-feedback?eventId=${EVENT_ID}`, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(overview({ overTime: [{ day: "2026-12-11", count: 6, average: 4 }], byTicketType: [{ id: "t1", name: "General", count: 6, average: 4 }], noTicket: 0, seriesDates: [] })),
  }));
  await page.goto(`/organizer/events/${EVENT_ID}/feedback`);
  await expect(page.getByRole("heading", { name: "Average rating" })).toBeVisible();
  await expect(page.getByTestId("feedback-trend")).toHaveCount(0);
});
