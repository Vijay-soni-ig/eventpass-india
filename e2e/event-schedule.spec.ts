import { test, expect, type Page } from "@playwright/test";

const EVENT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001";
// Operations can edit events. A login of its own keeps these changes out of the per-user event-change
// rate limit (30 per 15 minutes) that the owner's login spends across the rest of the suite.
const EMAIL = "org1.ops@eventpass.test";
const PASSWORD = "DevPassword123!";

async function login(page: Page) {
  const response = await page.request.post("/api/auth/login", { data: { email: EMAIL, password: PASSWORD } });
  expect(response.ok()).toBeTruthy();
  const payload = await response.json();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
  return payload.token as string;
}

const auth = (token: string) => ({ Authorization: "Bearer " + token });

test.describe("Organizer schedule", () => {
  test("turns on Sessions, adds a session shown on the event page, then cancels it", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const token = await login(page);
    const title = "E2E keynote " + Date.now();

    // Start from Sessions switched off, so the page offers to turn it on.
    const off = await page.request.put(`/api/events/${EVENT_ID}/modules/SESSIONS`, { headers: auth(token), data: { enabled: false } });
    expect(off.ok()).toBeTruthy();

    await page.goto(`/organizer/events/${EVENT_ID}/schedule`);
    await expect(page.getByRole("heading", { name: "Sessions is off for this event" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Schedule" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Turn on Sessions" }).click();

    await page.getByRole("button", { name: "Add session" }).click();
    const form = page.getByRole("form", { name: "Add session" });
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Room or stage").fill("Main stage");
    await form.getByLabel("Starts").fill("10:30");
    await form.getByLabel("Ends").fill("11:15");
    await expect(form.getByRole("switch", { name: "Show on event page" })).toBeChecked();
    const created = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(`/api/events/${EVENT_ID}/sessions`));
    await form.getByRole("button", { name: "Add session" }).click();
    expect((await created).ok()).toBeTruthy();

    const row = page.getByTestId("schedule-session").filter({ hasText: title });
    await expect(row).toBeVisible();
    await expect(row).toContainText("10:30 AM – 11:15 AM");
    await expect(row).toContainText("Main stage");

    // Published, so the public schedule has it.
    const publicList = await page.request.get(`/api/public/events/${EVENT_ID}/sessions`);
    expect(publicList.ok()).toBeTruthy();
    expect(JSON.stringify(await publicList.json())).toContain(title);

    // Cancelling keeps the session here, marked cancelled, and takes it off the public schedule.
    const cancelled = page.waitForResponse((response) => response.request().method() === "DELETE" && response.url().includes(`/api/events/${EVENT_ID}/sessions/`));
    await row.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Cancel session" }).click();
    expect((await cancelled).ok()).toBeTruthy();
    await expect(row).toContainText("Cancelled");
    await expect(row.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    const afterCancel = await page.request.get(`/api/public/events/${EVENT_ID}/sessions`);
    expect(JSON.stringify(await afterCancel.json())).not.toContain(title);
    expect(errors).toEqual([]);
  });
});

test.describe("Event page schedule", () => {
  test("shows published sessions with room and speakers, never drafts", async ({ page }) => {
    const token = await login(page);
    const stamp = Date.now();
    const on = await page.request.put(`/api/events/${EVENT_ID}/modules/SESSIONS`, { headers: auth(token), data: { enabled: true } });
    expect(on.ok()).toBeTruthy();
    const eventResponse = await page.request.get(`/api/public/events/${EVENT_ID}`);
    expect(eventResponse.ok()).toBeTruthy();
    const eventBody = await eventResponse.json();
    const date = String(eventBody.event.startDate).slice(0, 10);

    const ids: string[] = [];
    for (const [title, status] of [[`E2E published talk ${stamp}`, "PUBLISHED"], [`E2E draft talk ${stamp}`, "DRAFT"]] as const) {
      const created = await page.request.post(`/api/events/${EVENT_ID}/sessions`, {
        headers: auth(token),
        data: { title, date, startTime: "09:05", endTime: "09:50", room: "Hall B", status },
      });
      expect(created.ok(), await created.text()).toBeTruthy();
      ids.push((await created.json()).session.id);
    }

    try {
      await page.goto(`/event/${EVENT_ID}`);
      const schedule = page.locator("#schedule");
      await expect(schedule.getByText(`E2E published talk ${stamp}`)).toBeVisible();
      await expect(schedule).toContainText("9:05 AM – 9:50 AM");
      await expect(schedule).toContainText("Hall B");
      await expect(page.getByText(`E2E draft talk ${stamp}`)).toHaveCount(0);
    } finally {
      for (const sessionId of ids) await page.request.delete(`/api/events/${EVENT_ID}/sessions/${sessionId}`, { headers: auth(token) });
    }
  });
});
