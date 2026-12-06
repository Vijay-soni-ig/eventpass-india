import { test, expect, type Page } from "@playwright/test";

const EVENT_ID = "e2e-public-event-001";
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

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
  test("an upcoming event shows a live days/hours/minutes/seconds countdown", async ({ page }) => {
    await openEventWithDates(page, { startDate: isoDay(10), endDate: isoDay(11) });

    const countdown = page.getByTestId("event-countdown");
    await expect(countdown).toBeVisible();
    await expect(countdown).toContainText("Starts in");
    for (const unit of ["Days", "Hours", "Minutes", "Seconds"]) await expect(countdown).toContainText(unit);
    await expect(page.getByTestId("event-live-now")).toHaveCount(0);

    // About ten days out (the exact day depends on the time of day in India).
    const days = Number(await countdown.locator(".tabular-nums").first().innerText());
    expect(days).toBeGreaterThanOrEqual(8);
    expect(days).toBeLessThanOrEqual(10);

    // The seconds tile ticks.
    const seconds = countdown.locator(".tabular-nums").nth(3);
    const first = await seconds.innerText();
    await expect.poll(async () => seconds.innerText(), { timeout: 5000 }).not.toBe(first);

    // Screen readers get a single spoken summary instead of a per-second stream.
    await expect(page.getByRole("timer", { name: /Starts in \d+ days?, \d+ hours? and \d+ minutes?/ })).toBeVisible();
  });

  test("an event that is running shows Happening now instead of a countdown", async ({ page }) => {
    await openEventWithDates(page, { startDate: isoDay(-3), endDate: isoDay(3) });
    await expect(page.getByTestId("event-live-now")).toHaveText(/Happening now/);
    await expect(page.getByTestId("event-countdown")).toHaveCount(0);
  });

  test("a finished event shows neither", async ({ page }) => {
    await openEventWithDates(page, { startDate: isoDay(-10), endDate: isoDay(-9), ended: true });
    await expect(page.getByTestId("event-ended-notice")).toBeVisible();
    await expect(page.getByTestId("event-countdown")).toHaveCount(0);
    await expect(page.getByTestId("event-live-now")).toHaveCount(0);
  });
});
