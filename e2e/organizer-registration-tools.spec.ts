import { test, expect, type APIRequestContext } from "@playwright/test";

const PASSWORD = "DevPassword123!";

async function createOrganizerWithRegistrationEvent(request: APIRequestContext) {
  const unique = `ui-reg-tools-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const signup = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email: `${unique}@example.com`, password: PASSWORD, fullName: "E2E Registration Tools", userType: "organizer" },
  });
  expect(signup.status(), `organizer signup failed: ${await signup.text()}`).toBe(201);
  const token = (await signup.json()).token as string;
  const headers = { Authorization: `Bearer ${token}` };

  const profile = await request.put("/api/organizer/profile", {
    headers,
    data: {
      businessType: "Private Limited",
      address: "12 Ashram Road, Navrangpura",
      city: "Ahmedabad",
      state: "Gujarat",
      country: "India",
      description: "Organizer created for registration tools coverage.",
      website: "https://example.com",
      slug: unique,
      publicProfileEnabled: false,
    },
  });
  expect(profile.status(), `organizer profile setup failed: ${await profile.text()}`).toBe(200);

  const created = await request.post("/api/events", {
    headers,
    data: {
      eventType: "CONFERENCE",
      title: `E2E Registration Tools ${unique}`,
      city: "Ahmedabad",
      venue: "E2E Convention Centre",
      startDate: "2027-02-10",
      endDate: "2027-02-11",
      visibility: "public",
      status: "DRAFT",
    },
  });
  expect(created.status(), `event creation failed: ${await created.text()}`).toBe(201);
  const eventId = (await created.json()).event.id as string;

  const module = await request.put(`/api/events/${eventId}/modules/REGISTRATION`, { headers, data: { enabled: true } });
  expect(module.status(), `registration module failed: ${await module.text()}`).toBe(200);

  return { token, headers, eventId };
}

test.describe("Organizer registration tools", () => {
  test("organizer can turn on the waitlist and set a capacity, and the settings persist", async ({ page, request }) => {
    const { token, headers, eventId } = await createOrganizerWithRegistrationEvent(request);
    await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
    await page.goto(`/organizer/registrations?eventId=${eventId}`);
    await page.getByRole("tab", { name: "Settings & reports" }).click();

    await expect(page.getByRole("heading", { name: "Registration settings" })).toBeVisible();
    const waitlist = page.getByLabel("Waitlist when full");
    await expect(waitlist).not.toBeChecked();

    await page.getByLabel(/^Capacity/).fill("5");
    await waitlist.click();
    await expect(waitlist).toBeChecked();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Registration settings saved")).toBeVisible();

    const saved = await request.get(`/api/organizer/registrations/settings/${eventId}`, { headers });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const { settings } = await saved.json();
    expect(settings.capacity).toBe(5);
    expect(settings.waitlistEnabled).toBe(true);

    // A reload shows what was saved, on the same tab.
    await page.reload();
    await expect(page.getByLabel("Waitlist when full")).toBeChecked();
    await expect(page.getByLabel(/^Capacity/)).toHaveValue("5");
  });

  test("organizer can schedule, see and remove an emailed registration report", async ({ page, request }) => {
    const { token, headers, eventId } = await createOrganizerWithRegistrationEvent(request);
    await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
    await page.goto(`/organizer/registrations?eventId=${eventId}`);
    await page.getByRole("tab", { name: "Settings & reports" }).click();

    await expect(page.getByRole("heading", { name: "Emailed report" })).toBeVisible();
    await page.getByLabel("How often").click();
    await page.getByRole("option", { name: "Every Monday" }).click();
    await page.getByRole("button", { name: "Schedule report" }).click();
    await expect(page.getByText("Report scheduled")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /Next report:/ })).toBeVisible();

    const scheduled = await request.get(`/api/organizer/registrations/report-schedule/${eventId}`, { headers });
    const { schedule } = await scheduled.json();
    expect(schedule.frequency).toBe("WEEKLY");
    expect(schedule.enabled).toBe(true);
    expect(new Date(schedule.nextRunAt).getUTCDay()).toBe(1);

    await page.getByRole("button", { name: "Pause" }).click();
    await expect(page.getByText("Report paused")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Paused." })).toBeVisible();

    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText("Report removed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Schedule report" })).toBeVisible();

    const removed = await request.get(`/api/organizer/registrations/report-schedule/${eventId}`, { headers });
    expect((await removed.json()).schedule).toBeNull();
  });
});
