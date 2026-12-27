import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { markExhibitorKycVerified } from "./helpers/kyc";

const PASSWORD = "TestPassword123!";
const ORGANIZER_EMAIL = "org1.owner@eventpass.test";
const EXHIBITION_ID = "e2e-guided-stall-booking-exhibition-001";

async function login(page: Page, email: string, password: string) {
  const response = await page.request.post("/api/auth/login", { data: { email, password } });
  expect(response.status(), await response.text()).toBe(200);
  const body = await response.json();
  expect(body.token).toBeTruthy();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), body.token);
}

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(dimensions.document, `document overflowed at ${dimensions.viewport}px: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(dimensions.viewport + 1);
  expect(dimensions.body, `body overflowed at ${dimensions.viewport}px: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(dimensions.viewport + 1);
}

test("approved exhibitor reviews the reserved stall and only confirms after server-verified payment", async ({ page }) => {
  const suffix = randomUUID();
  const organizerLogin = await page.request.post("/api/auth/login", {
    data: { email: ORGANIZER_EMAIL, password: "DevPassword123!" },
  });
  expect(organizerLogin.status(), await organizerLogin.text()).toBe(200);
  const organizer = await organizerLogin.json();
  const organizerHeaders = { Authorization: `Bearer ${organizer.token}` };

  const stallResponse = await page.request.post(`/api/exhibitions/${EXHIBITION_ID}/stalls`, {
    headers: organizerHeaders,
    data: { code: `P3-${suffix.slice(0, 8)}`, stallType: "standard", size: "3m x 3m", price: 12500 },
  });
  expect(stallResponse.status(), await stallResponse.text()).toBe(201);
  const stall = (await stallResponse.json()).stall;

  const addOnResponse = await page.request.post(`/api/exhibitions/${EXHIBITION_ID}/add-ons`, {
    headers: organizerHeaders,
    data: {
      name: `Power connection ${suffix.slice(0, 8)}`,
      description: "Dedicated electrical connection",
      price: 250,
      maxQuantityPerBooking: 2,
    },
  });
  expect(addOnResponse.status(), await addOnResponse.text()).toBe(201);
  const addOn = (await addOnResponse.json()).addOn;
  expect(addOn.id).toBeTruthy();

  const signup = await page.request.post("/api/auth/signup", {
    data: { acceptedTerms: true,
      email: `phase3-${suffix}@example.com`,
      password: PASSWORD,
      fullName: "Phase 3 Booking Exhibitor",
      userType: "exhibitor",
      companyName: "Phase 3 Booking Exhibits",
    },
  });
  expect(signup.status(), await signup.text()).toBe(201);
  const exhibitor = await signup.json();

  const application = await page.request.post("/api/exhibitor/participations", {
    headers: { Authorization: `Bearer ${exhibitor.token}` },
    data: { exhibitionId: EXHIBITION_ID },
  });
  expect(application.status(), await application.text()).toBe(201);
  const participation = (await application.json()).participation;
  await markExhibitorKycVerified(`phase3-${suffix}@example.com`);

  const approval = await page.request.patch(
    `/api/exhibitions/${EXHIBITION_ID}/exhibitors/${participation.id}`,
    { headers: organizerHeaders, data: { status: "approved" } },
  );
  expect(approval.status(), await approval.text()).toBe(200);

  await login(page, `phase3-${suffix}@example.com`, PASSWORD);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/exhibitor-dashboard/participations");
  await expect(page.getByRole("heading", { name: "My bookings" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Select stall" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Choose a stall" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  // Tapping a stall only selects it; nothing is reserved until the exhibitor confirms.
  await page.getByRole("button", { name: new RegExp(stall.code) }).click();
  const reserve = page.getByRole("button", { name: "Reserve this stall" });
  await expect(reserve).toBeVisible();
  await expect(page.getByText("We hold it for 1 hour while you review and pay.")).toBeVisible();
  await reserve.click();

  // Reserving a stall opens the 3-step booking flow straight away.
  const booking = page.getByRole("dialog");
  await expect(booking.getByRole("heading", { name: "Complete Booking" })).toBeVisible();
  await expect(booking.getByRole("heading", { name: "Exhibition Details" })).toBeVisible();
  await expect(booking.getByText("Bengaluru Tech & Startup Expo 2026")).toBeVisible();
  // The server's hold deadline is shown as a live countdown (about 1 hour after reserving).
  await expect(booking.getByText(/Stall held for you for (59|60):\d\d/)).toBeVisible();
  await expect(booking.getByRole("list", { name: "Booking progress" })).toContainText(/Review.*Add-ons.*Payment/);
  await expectNoHorizontalOverflow(page);
  await booking.getByRole("button", { name: "Continue", exact: true }).click();

  // Step 2: optional add-ons with a running total.
  await expect(booking.getByText("Power connection", { exact: false }).first()).toBeVisible();
  const addPower = booking.getByRole("button", { name: /Add one Power connection/ }).first();
  await addPower.click();
  await addPower.click();
  await expect(booking.getByText("Estimated total")).toBeVisible();
  await expect(booking.getByText("Estimated total").locator("xpath=..")).toContainText("₹13,000");
  await expectNoHorizontalOverflow(page);
  await booking.getByRole("button", { name: "Continue", exact: true }).click();

  // Step 3: server-priced payment summary, policies and terms. Payment needs the terms accepted.
  await expect(booking.getByRole("heading", { name: "Payment Summary" })).toBeVisible();
  await expect(booking.getByText("Power connection", { exact: false }).first()).toBeVisible();
  await expect(booking.getByText("₹500.00", { exact: true })).toBeVisible();
  await expect(booking.getByText("Subtotal", { exact: true }).locator("xpath=..")).toContainText("₹13,000.00");
  await expect(booking.getByText("Total", { exact: true }).locator("xpath=..")).toContainText("₹13,000.00");
  await expectNoHorizontalOverflow(page);
  await expect(booking.getByText("Full refund up to 7 days before the event; no refunds within 7 days.")).toBeVisible();
  await expect(booking.getByText("Standard exhibitor and visitor terms apply.")).toBeVisible();
  const payButton = booking.getByRole("button", { name: /^Pay ₹13,000/ });
  await expect(payButton).toBeDisabled();
  // A disabled Pay button says why.
  await expect(booking.getByText(/to pay\.$/)).toBeVisible();
  await booking.getByLabel("I have read and agree to the booking terms.").check();
  await expect(payButton).toBeEnabled();
  await expect(booking.getByText(/to pay\.$/)).toHaveCount(0);
  await payButton.click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Test Payment Gateway" })).toBeVisible();
  await page.getByRole("button", { name: "Simulate Success" }).click();
  // Only the server-verified payment confirms the booking.
  await expect(page).toHaveURL(/\/exhibitor-dashboard\/participations\/[^/]+\/confirmed$/);
  await expect(page.getByRole("heading", { name: "Booking Confirmed!" })).toBeVisible();
});

test("an exhibitor changes, releases and confirms a free stall, and gets it back after cancelling", async ({ page }) => {
  const suffix = randomUUID();
  const organizerLogin = await page.request.post("/api/auth/login", { data: { email: ORGANIZER_EMAIL, password: "DevPassword123!" } });
  const organizerHeaders = { Authorization: `Bearer ${(await organizerLogin.json()).token}` };
  const addStall = async (code: string, price: number) => {
    const response = await page.request.post(`/api/exhibitions/${EXHIBITION_ID}/stalls`, { headers: organizerHeaders, data: { code, stallType: "standard", size: "3m x 3m", price } });
    expect(response.status(), await response.text()).toBe(201);
    return code;
  };
  const paid = await addStall(`CH-${suffix.slice(0, 6)}`, 9000);
  const free = await addStall(`FR-${suffix.slice(0, 6)}`, 0);

  const email = `change-${suffix}@example.com`;
  const signup = await page.request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email, password: PASSWORD, fullName: "Change Stall Exhibitor", userType: "exhibitor", companyName: "Change Stall Exhibits" },
  });
  expect(signup.status(), await signup.text()).toBe(201);
  const application = await page.request.post("/api/exhibitor/participations", {
    headers: { Authorization: `Bearer ${(await signup.json()).token}` },
    data: { exhibitionId: EXHIBITION_ID },
  });
  const participation = (await application.json()).participation;
  await markExhibitorKycVerified(email);
  const approval = await page.request.patch(`/api/exhibitions/${EXHIBITION_ID}/exhibitors/${participation.id}`, { headers: organizerHeaders, data: { status: "approved" } });
  expect(approval.status(), await approval.text()).toBe(200);

  await login(page, email, PASSWORD);
  await page.goto("/exhibitor-dashboard/participations");
  const card = page.locator(`#booking-${participation.id}`);
  const booking = page.getByRole("dialog", { name: "Complete booking" });

  await card.getByRole("button", { name: "Select stall" }).click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(paid) }).click();
  await page.getByRole("button", { name: "Reserve this stall" }).click();
  await expect(booking.getByText(paid)).toBeVisible();
  await page.keyboard.press("Escape");

  // Change to another one: the first stall is free again.
  await card.getByRole("button", { name: "Change stall" }).click();
  const change = page.getByRole("dialog", { name: "Change your stall" });
  await expect(change.getByText(`You hold stall ${paid}.`, { exact: false })).toBeVisible();
  await change.getByRole("button", { name: new RegExp(free) }).click();
  await change.getByRole("button", { name: "Switch to this stall" }).click();
  await expect(booking.getByText(free)).toBeVisible();
  await page.keyboard.press("Escape");

  // Release it: still approved, and both stalls can be chosen.
  await card.getByRole("button", { name: "Release stall" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Release stall" }).click();
  await card.getByRole("button", { name: "Select stall" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: new RegExp(paid) })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(free) }).click();
  await page.getByRole("button", { name: "Reserve this stall" }).click();

  // Nothing to pay, so no payment screen.
  await booking.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(booking.getByText("Estimated total")).toBeVisible();
  await booking.getByRole("button", { name: "Continue", exact: true }).click();
  await booking.getByLabel("I have read and agree to the booking terms.").check();
  await booking.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page).toHaveURL(/\/confirmed$/);

  await page.goto("/exhibitor-dashboard/participations");
  await card.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel booking" }).click();
  await expect(card.getByRole("button", { name: "Apply again" })).toBeVisible();
});
