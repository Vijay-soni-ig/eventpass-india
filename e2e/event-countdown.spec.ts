import { test, expect, type Page } from "@playwright/test";

const EVENT_ID = "e2e-public-event-001";
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (offsetDays: number) => new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * DAY_MS).toISOString().slice(0, 10);

// Re-dates the seeded public event in the browser so each phase can be checked on any day.
async function openEventWithDates(page: Page, dates: { startDate: string; endDate: string; ended?: boolean }) {
  const response = await page.request.get(`/api/public/events/${EVENT_ID}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  const payload = await response.json();
  payload.event.startDate = dates.startDate;
  payload.event.endDate = dates.endDate;
  payload.event.startTime = null;
  payload.event.endTime = null;
  payload.ended = dates.ended ?? false;
  await page.route(`**/api/public/events/${EVENT_ID}`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }));
  await page.goto(`/event/${EVENT_ID}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

test.describe("Event countdown", () => {
  test("an upcoming event says how far off it is, in one line", async ({ page }) => {
    await openEventWithDates(page, { startDate: isoDay(10), endDate: isoDay(11) });

    const countdown = page.getByTestId("event-countdown");
    await expect(countdown).toBeVisible();
    // About ten days out (the exact day depends on the time of day in India).
    await expect(countdown).toHaveText(/^Starts in (8|9|10) days$/);
    await expect(page.getByRole("timer", { name: /^Starts in \d+ days?$/ })).toBeVisible();
    await expect(page.getByTestId("event-stage-chip")).not.toHaveText(/Happening now/);
  });

  test("an event that is running says Happening now instead of a countdown", async ({ page }) => {
    await openEventWithDates(page, { startDate: isoDay(-3), endDate: isoDay(3) });
    await expect(page.getByTestId("event-stage-chip")).toHaveText(/Happening now/);
    await expect(page.getByTestId("event-countdown")).toHaveCount(0);
  });

  test("a finished event shows no countdown", async ({ page }) => {
    await openEventWithDates(page, { startDate: isoDay(-10), endDate: isoDay(-9), ended: true });
    await expect(page.getByTestId("event-ended-notice")).toBeVisible();
    await expect(page.getByTestId("event-countdown")).toHaveCount(0);
  });
});
