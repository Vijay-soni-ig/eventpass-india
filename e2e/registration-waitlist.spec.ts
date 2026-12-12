import { test, expect } from "@playwright/test";
import { signInAsVisitor } from "./helpers/visitorSession";

const EVENT_ID = "e2e-public-event-001";

// The seeded public event does not have registration switched on, so the public payload is
// adjusted in the browser (same approach as the keyboard registration journey).
async function enableRegistration(page: import("@playwright/test").Page) {
  const eventResponse = await page.request.get(`/api/public/events/${EVENT_ID}`);
  expect(eventResponse.ok(), await eventResponse.text()).toBeTruthy();
  const payload = await eventResponse.json();
  payload.event.moduleEnablements = [
    ...(payload.event.moduleEnablements ?? []).filter((module: { moduleType: string }) => module.moduleType !== "REGISTRATION"),
    { moduleType: "REGISTRATION" },
  ];
  await page.route(`**/api/public/events/${EVENT_ID}`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }));
}

async function fillAndSubmit(page: import("@playwright/test").Page) {
  // Registering needs an account.
  await signInAsVisitor(page, "waitlist");
  await page.goto(`/event/${EVENT_ID}/register`);
  await page.getByLabel("Full name").fill("E2E Waitlist Visitor");
  await page.getByLabel("Email").fill("e2e-waitlist-visitor@example.com");
  await page.getByLabel(/consent/i).check();
  await page.getByRole("button", { name: "Complete registration" }).click();
}

test.describe("Registration waitlist (public)", () => {
  test("a visitor who registers for a full event sees they are on the waitlist, with no ticket step", async ({ page }) => {
    await enableRegistration(page);
    await page.route("**/api/registrations", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const submitted = route.request().postDataJSON();
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ registration: { id: "e2e-waitlisted-registration", status: "WAITLISTED", fullName: submitted.fullName, email: submitted.email } }),
      });
    });

    await fillAndSubmit(page);

    await expect(page.getByRole("heading", { name: "You're on the waitlist" })).toBeVisible();
    await expect(page.getByText(/full right now/i)).toBeVisible();
    await expect(page.getByText("e2e-waitlist-visitor@example.com")).toBeVisible();
    await expect(page.getByRole("link", { name: "Continue to tickets" })).toHaveCount(0);
    // A signed-in visitor is pointed to their registrations.
    await expect(page.getByRole("link", { name: "View my registrations" })).toBeVisible();
  });

  test("a full event without a waitlist still shows the capacity error", async ({ page }) => {
    await enableRegistration(page);
    await page.route("**/api/registrations", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ error: "Registration capacity has been reached" }),
      });
    });

    await fillAndSubmit(page);

    await expect(page.getByRole("alert").filter({ hasText: "Registration capacity has been reached" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "You're on the waitlist" })).toHaveCount(0);
  });
});
