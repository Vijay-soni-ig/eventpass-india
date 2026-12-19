import { test, expect, type APIRequestContext } from "@playwright/test";

const PASSWORD = "DevPassword123!";

async function createExhibitor(request: APIRequestContext) {
  const email = `e2e-exhibitor-onboarding-${Date.now()}@example.com`;
  const response = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email, password: PASSWORD, fullName: "E2E Exhibitor", userType: "exhibitor" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<{ token: string }>;
}

test.describe("Exhibitor onboarding routing", () => {
  test("exhibitor signup does not enter organizer onboarding", async ({ page, request }) => {
    const { token } = await createExhibitor(request);
    const failedBusinessReads: number[] = [];
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === "/api/business" && response.status() >= 400) failedBusinessReads.push(response.status());
    });
    await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
    await page.goto("/auth");
    await expect(page).toHaveURL(/\/exhibitor-dashboard$/);
    await expect(page.getByRole("heading", { name: "Confirmed exhibitions", exact: true })).toBeVisible();
    // First visit: a plain welcome with the next step, not "Welcome back", and no error reading the (missing) business.
    await expect(page.getByText("Welcome,", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Set up your business" })).toBeVisible();
    await expect(page.getByText("Restricted", { exact: true })).toHaveCount(0);
    expect(failedBusinessReads).toEqual([]);
  });

  test("direct organizer onboarding URL redirects exhibitor to their home route", async ({ page, request }) => {
    const { token } = await createExhibitor(request);
    await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
    await page.goto("/onboarding");
    await expect(page).toHaveURL(/\/exhibitor-dashboard$/);
    await expect(page.getByRole("heading", { name: "Confirmed exhibitions", exact: true })).toBeVisible();
  });
});
