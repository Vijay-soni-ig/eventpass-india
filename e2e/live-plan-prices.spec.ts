import { test, expect, type APIRequestContext } from "@playwright/test";

const PASSWORD = "DevPassword123!";

async function adminToken(request: APIRequestContext) {
  const login = await request.post("/api/auth/login", { data: { email: "platform.admin@eventpass.test", password: PASSWORD } });
  expect(login.status(), `platform admin login failed: ${await login.text()}`).toBe(200);
  return (await login.json()).token as string;
}

async function organizerToken(request: APIRequestContext) {
  const unique = `ui-live-prices-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const signup = await request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email: `${unique}@example.com`, password: PASSWORD, fullName: "E2E Live Prices", userType: "organizer" },
  });
  expect(signup.status(), `organizer signup failed: ${await signup.text()}`).toBe(201);
  const token = (await signup.json()).token as string;
  const profile = await request.put("/api/organizer/profile", {
    headers: { Authorization: `Bearer ${token}` },
    data: { businessType: "Private Limited", address: "12 Ashram Road", city: "Ahmedabad", state: "Gujarat", country: "India", description: "Live price coverage.", website: "https://example.com", slug: unique, publicProfileEnabled: false },
  });
  expect(profile.status(), `organizer profile setup failed: ${await profile.text()}`).toBe(200);
  return token;
}

test.describe("Plan prices are edited in one place", () => {
  test("a price and limit changed on the admin Plans page shows on /pricing and in the organizer's plan panel", async ({ page, browser, request }) => {
    const admin = await adminToken(request);
    try {
      await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), admin);
      await page.goto("/platform/plans");
      await expect(page.getByRole("heading", { name: "Plans", exact: true })).toBeVisible();

      const basicCard = page.getByRole("heading", { name: "Basic", exact: true }).locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
      await basicCard.getByRole("button", { name: "Edit plan" }).click();
      await page.getByLabel("Price (₹)", { exact: true }).fill("5599");
      await page.getByLabel("Attendees per event", { exact: true }).fill("1100");
      await page.getByRole("button", { name: "Save plan" }).click();
      await expect(page.getByText("Basic updated.")).toBeVisible();

      // The public Pricing page, with no sign-in.
      const visitor = await browser.newContext();
      const publicPage = await visitor.newPage();
      await publicPage.goto("/pricing");
      await expect(publicPage.getByText("₹5,599").first()).toBeVisible();
      await expect(publicPage.getByText("Exhibitions from ₹5,599 per event")).toBeVisible();
      await expect(publicPage.getByText("1 event · 1,100 attendees · 50 stalls · 3 team seats").first()).toBeVisible();
      await visitor.close();

      // The organizer's own plan panel shows the same limits.
      const organizer = await browser.newContext();
      const organizerPage = await organizer.newPage();
      await organizerPage.addInitScript((value) => localStorage.setItem("eventpass_token", value), await organizerToken(request));
      await organizerPage.goto("/organizer/plan");
      await expect(organizerPage.getByText("1 event · 1,100 attendees · 50 stalls · 3 team seats").first()).toBeVisible();
      await organizer.close();
    } finally {
      // Put the real Basic plan back whatever happened above.
      const restore = await request.patch("/api/platform/plan-catalogue/plan-basic", {
        headers: { Authorization: `Bearer ${admin}` },
        data: { price: 4999, attendeePerEventLimit: 1000 },
      });
      expect(restore.status()).toBe(200);
    }
  });

  test("an add-on price edited on the Plans page shows on /pricing", async ({ page, browser, request }) => {
    const admin = await adminToken(request);
    const rates = await request.get("/api/platform/plan-catalogue/add-on-rates", { headers: { Authorization: `Bearer ${admin}` } });
    const rate = (await rates.json()).rates.find((r: { planCode: string; kind: string }) => r.planCode === "growth_annual" && r.kind === "ANNUAL_EVENT");
    try {
      await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), admin);
      await page.goto("/platform/plans");
      await page.getByRole("button", { name: "Edit Extra event on Growth Annual on Growth Annual" }).click();
      await page.getByLabel("Price per pack (₹)").fill("10999");
      await page.getByRole("button", { name: "Save add-on" }).click();
      await expect(page.getByText("Add-on price saved.")).toBeVisible();

      const visitor = await browser.newContext();
      const publicPage = await visitor.newPage();
      await publicPage.goto("/pricing");
      await expect(publicPage.getByText("₹10,999 each")).toBeVisible();
      await visitor.close();
    } finally {
      const restore = await request.patch(`/api/platform/plan-catalogue/add-on-rates/${rate.id}`, { headers: { Authorization: `Bearer ${admin}` }, data: { price: rate.price } });
      expect(restore.status()).toBe(200);
    }
  });

  test("a launch offer edited on the Plans page is quoted in the Pricing page FAQ", async ({ page, browser, request }) => {
    const admin = await adminToken(request);
    try {
      await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), admin);
      await page.goto("/platform/plans");
      await page.getByLabel("Discount (%)").fill("40");
      await page.getByRole("button", { name: "Save launch offers" }).click();
      await expect(page.getByText("Launch offers saved.")).toBeVisible();

      const visitor = await browser.newContext();
      const publicPage = await visitor.newPage();
      await publicPage.goto("/pricing");
      await publicPage.getByRole("button", { name: "Is there a launch offer?" }).click();
      await expect(publicPage.getByText(/40% off Basic, Starter and Growth/)).toBeVisible();
      await visitor.close();
    } finally {
      const restore = await request.patch("/api/platform/plan-catalogue/launch-offers", { headers: { Authorization: `Bearer ${admin}` }, data: { foundingDiscountPercent: 50 } });
      expect(restore.status()).toBe(200);
    }
  });
});
