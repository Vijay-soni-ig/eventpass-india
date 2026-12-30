import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";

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

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function signedIn(browser: Browser, token: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
  return page;
}

async function openPricing(browser: Browser) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/pricing");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return page;
}

test.describe("Plans are edited in one place", () => {
  // Every test changes the same live plans, so one at a time.
  test.describe.configure({ mode: "serial" });

  test("price, limits, name and text changed by an admin show on /pricing and in the organizer's plan page", async ({ browser, request }) => {
    const admin = await adminToken(request);
    try {
      const page = await signedIn(browser, admin);
      await page.goto("/platform/plans");
      await expect(page.getByRole("heading", { name: "Plans", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Change Basic" }).click();
      const save = page.getByRole("button", { name: "Save", exact: true });
      await expect(save).toBeDisabled();
      await page.getByLabel("Price (₹)", { exact: true }).fill("5599");
      await page.getByLabel("Attendees per event", { exact: true }).fill("1100");
      await page.getByLabel("Plan name", { exact: true }).fill("Basic Plus");
      await page.getByLabel("Short line", { exact: true }).fill("Fairs in one hall");
      await expect(page.getByText("Price goes from ₹4,999 to ₹5,599. New purchases only. Organizers who already paid keep what they bought.")).toBeVisible();
      await save.click();
      await expect(page.getByText("Basic Plus saved.")).toBeVisible();

      const publicPage = await openPricing(browser);
      const plans = publicPage.getByRole("tabpanel", { name: "Exhibitions" });
      await expect(plans.getByRole("heading", { name: "Basic Plus" })).toBeVisible();
      await expect(plans.getByText("₹5,599")).toBeVisible();
      await expect(plans.getByText("Fairs in one hall")).toBeVisible();
      await expect(plans.getByRole("listitem").filter({ hasText: "1,100 attendees" })).toBeVisible();
      await expect(plans.getByRole("link", { name: "Choose Basic Plus" })).toBeVisible();

      // The organizer's own page sells the same thing, with the plan picked on the website first.
      const organizer = await signedIn(browser, await organizerToken(request));
      await organizer.goto("/organizer/plan?choose=basic");
      await expect(organizer.getByRole("button", { name: "Choose Basic Plus" })).toBeVisible();
      await expect(organizer.getByRole("listitem").filter({ hasText: "1,100 attendees" })).toBeVisible();
    } finally {
      const restore = await request.patch("/api/platform/plan-catalogue/plan-basic", {
        headers: bearer(admin),
        data: { price: 4999, attendeePerEventLimit: 1000, name: "Basic", websiteTagline: "Small fairs and conferences" },
      });
      expect(restore.status()).toBe(200);
    }
  });

  test("a plan switched off is gone from /pricing, and Free can't be switched off", async ({ browser, request }) => {
    const admin = await adminToken(request);
    try {
      const page = await signedIn(browser, admin);
      await page.goto("/platform/plans");
      await expect(page.getByRole("switch", { name: "Growth Annual on website" })).toBeChecked();
      await expect(page.getByRole("switch", { name: "Free on website" })).toHaveCount(0);
      await page.getByRole("switch", { name: "Growth Annual on website" }).click();
      await page.getByRole("button", { name: "Take it off" }).click();
      await expect(page.getByText("Growth Annual is off the website.")).toBeVisible();

      const publicPage = await openPricing(browser);
      await expect(publicPage.getByRole("heading", { name: "Enterprise" })).toBeVisible();
      await expect(publicPage.getByRole("heading", { name: "Growth", exact: true })).toBeVisible();
      await expect(publicPage.getByText("Growth Annual")).toHaveCount(0);
    } finally {
      expect((await request.patch("/api/platform/plan-catalogue/plan-growth-annual", { headers: bearer(admin), data: { active: true } })).status()).toBe(200);
    }
  });

  test("a launch offer edited by an admin is quoted on /pricing", async ({ browser, request }) => {
    const admin = await adminToken(request);
    try {
      const page = await signedIn(browser, admin);
      await page.goto("/platform/plans");
      await page.getByRole("tab", { name: "Launch offers" }).click();
      await page.getByRole("button", { name: "Change First organizers" }).click();
      await page.getByLabel("Discount (%)").fill("40");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Launch offer saved.")).toBeVisible();

      const publicPage = await openPricing(browser);
      await expect(publicPage.getByText(/40% off Basic, Starter and Growth/).first()).toBeVisible();
      await publicPage.getByRole("button", { name: "How it works" }).click();
      await expect(publicPage.getByText(/You see your price in Plan & billing before you pay/)).toBeVisible();
    } finally {
      expect((await request.patch("/api/platform/plan-catalogue/launch-offers", { headers: bearer(admin), data: { foundingDiscountPercent: 50 } })).status()).toBe(200);
    }
  });

  test("a new organizer goes from the website to the plan they chose", async ({ browser, request }) => {
    const page = await openPricing(browser);
    await page.getByRole("link", { name: "Choose Starter" }).click();
    await expect(page).toHaveURL(/\/auth\?tab=signup&as=organizer&redirect=/);
    // Signing up and the page setup have their own tests; the choice has to survive both.
    const token = await organizerToken(request);
    await page.evaluate((value) => localStorage.setItem("eventpass_token", value), token);
    await page.goto("/onboarding");
    await expect(page).toHaveURL(/\/organizer\/plan\?choose=starter$/);
    await expect(page.getByText("Your choice")).toBeVisible();
    await expect(page.getByRole("button", { name: "Choose Starter" })).toBeVisible();
  });

  test("a full stall limit offers an add-on, and the stall that was typed saves after paying", async ({ browser, request }) => {
    const admin = await adminToken(request);
    const rates = await request.get("/api/platform/plan-catalogue/add-on-rates", { headers: bearer(admin) });
    const rate = (await rates.json()).rates.find((r: { planCode: string; kind: string }) => r.planCode === "free" && r.kind === "STALLS");
    try {
      // The price an admin sets is the one offered.
      const adminPage = await signedIn(browser, admin);
      await adminPage.goto("/platform/plans");
      await adminPage.getByRole("tab", { name: "Add-ons" }).click();
      await adminPage.getByRole("button", { name: "Change 10 stalls on Free" }).click();
      await adminPage.getByLabel("Price (₹)", { exact: true }).fill("1777");
      await adminPage.getByRole("button", { name: "Save", exact: true }).click();
      await expect(adminPage.getByText("Add-on saved.")).toBeVisible();

      const token = await organizerToken(request);
      const created = await request.post("/api/exhibitions", {
        headers: bearer(token),
        data: {
          name: `Full Hall ${Date.now()}`, status: "draft", visibility: "public", venue: "Hall 1", city: "Ahmedabad", startDate: "2027-06-01", endDate: "2027-06-02", ticketTypes: [],
          stalls: Array.from({ length: 20 }, (_, i) => ({ code: `F-${i + 1}`, stallType: "standard", size: "3m x 3m", price: 4000 })),
        },
      });
      expect(created.status(), await created.text()).toBe(201);
      const { exhibition } = await created.json();

      const page = await signedIn(browser, token);
      await page.goto(`/organizer/stalls?exhibitionId=${exhibition.id}`);
      await page.getByRole("button", { name: "Add stall" }).first().click();
      await page.getByLabel("Stall code").fill("F-21");
      await page.getByLabel("Size").fill("3x3m");
      await page.getByLabel("Price (₹)").fill("4000");
      await page.getByRole("dialog").getByRole("button", { name: "Add stall" }).click();

      const offer = page.getByRole("dialog", { name: "You have used all 20 stalls" });
      await expect(offer).toBeVisible();
      await expect(offer.getByText("₹1,777")).toBeVisible();
      // Their first Growth event is free today, so that is offered before a plan that costs money.
      await expect(offer.getByRole("button", { name: "Move to Growth" })).toBeVisible();
      await offer.getByRole("button", { name: "Add 10 stalls" }).click();
      await page.getByRole("button", { name: "Simulate Success" }).click();
      await expect(page.getByText("10 stalls added.")).toBeVisible();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Go on" }).click();

      // The form is still there with what was typed.
      await expect(page.getByLabel("Stall code")).toHaveValue("F-21");
      await page.getByRole("dialog").getByRole("button", { name: "Add stall" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const stalls = await request.get(`/api/exhibitions/${exhibition.id}`, { headers: bearer(token) });
      expect((await stalls.json()).exhibition.stalls.map((s: { code: string }) => s.code)).toContain("F-21");

      await page.goto("/organizer/plan");
      await expect(page.getByText("21 of 30")).toBeVisible();
      await page.getByRole("button", { name: "Past payments" }).click();
      await expect(page.getByText("₹1,777")).toBeVisible();
    } finally {
      expect((await request.patch(`/api/platform/plan-catalogue/add-on-rates/${rate.id}`, { headers: bearer(admin), data: { price: rate.price } })).status()).toBe(200);
    }
  });
});
