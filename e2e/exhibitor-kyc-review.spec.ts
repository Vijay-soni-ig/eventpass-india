import { test, expect, type Page } from "@playwright/test";

const PASSWORD = "TestPassword123!";
const PLATFORM_ADMIN_EMAIL = "platform.admin@eventpass.test";
const PLATFORM_ADMIN_PASSWORD = "DevPassword123!";

async function login(page: Page, email: string, password: string) {
  const response = await page.request.post("/api/auth/login", { data: { email, password } });
  expect(response.status(), await response.text()).toBe(200);
  const body = await response.json();
  expect(body.token).toBeTruthy();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), body.token);
}

test("exhibitor submits KYC documents and Super Admin reviews and verifies them", async ({ page, browser }) => {
  const suffix = Date.now().toString();
  const email = `kyc-e2e-${suffix}@example.com`;
  const signup = await page.request.post("/api/auth/signup", {
    data: { acceptedTerms: true, email, password: PASSWORD, fullName: "KYC E2E Exhibitor", userType: "exhibitor" },
  });
  expect(signup.status(), await signup.text()).toBe(201);
  const account = await signup.json();
  const onboarding = await page.request.get("/api/onboarding", { headers: { Authorization: `Bearer ${account.token}` } });
  expect(onboarding.status(), await onboarding.text()).toBe(200);

  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), account.token);
  await page.goto("/exhibitor-dashboard/documents");
  await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
  await page.getByLabel("Document category").selectOption("gst_certificate");
  await page.locator('input[type="file"][aria-label="Choose a PDF or image document"]').setInputFiles({
    name: "gst-certificate.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\nKYC E2E fixture"),
  });
  await expect(page.getByText("gst-certificate.pdf")).toBeVisible();
  await page.getByRole("button", { name: "Preview gst-certificate.pdf" }).click();
  await expect(page.getByTitle("gst-certificate.pdf")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTitle("gst-certificate.pdf")).toBeHidden();
  // PAN card and business registration are the required KYC evidence; the GST certificate is optional.
  for (const [category, name] of [["pan_card", "pan-card.pdf"], ["business_registration", "business-registration.pdf"]] as const) {
    await page.getByLabel("Document category").selectOption(category);
    await page.locator('input[type="file"][aria-label="Choose a PDF or image document"]').setInputFiles({
      name,
      mimeType: "application/pdf",
      buffer: Buffer.from(`%PDF-1.7\nKYC E2E fixture ${name}`),
    });
    await expect(page.getByText(name)).toBeVisible();
  }
  // The reviewer checks the documents against the PAN and registration number, which the KYC page collects.
  const numbers = await page.request.put("/api/business", {
    headers: { Authorization: `Bearer ${account.token}` },
    data: { pan: "ABCDE1234F", registrationNumber: "U74999DL2020PTC123456" },
  });
  expect(numbers.status(), await numbers.text()).toBe(200);
  await page.reload();
  // The submit button is only enabled once the two required documents and both numbers are in.
  await expect(page.getByRole("button", { name: "Submit KYC for review" })).toBeEnabled();
  await page.getByRole("button", { name: "Submit KYC for review" }).click();
  // The KYC panel shows its status as a badge next to "Exhibitor KYC".
  await expect(page.getByText("Exhibitor KYC").locator("xpath=..").getByText("Submitted", { exact: true })).toBeVisible();

  const adminContext = await browser.newContext({ baseURL: test.info().project.use.baseURL ?? "http://127.0.0.1:8080" });
  const adminPage = await adminContext.newPage();
  await login(adminPage, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD);
  await adminPage.goto("/platform/exhibitors/kyc-review");
  await expect(adminPage.getByRole("heading", { name: "Exhibitor KYC review" })).toBeVisible();
  await adminPage.getByRole("textbox", { name: "Search exhibitor KYC queue" }).fill(email);
  const queueRow = adminPage.locator("div.rounded-xl.border").filter({ hasText: email }).first();
  await expect(queueRow).toBeVisible();
  await expect(queueRow.getByText("KYC E2E Exhibitor", { exact: true })).toBeVisible();
  await queueRow.getByRole("link", { name: "Review documents" }).click();

  await expect(adminPage.getByRole("heading", { name: "Unnamed business" })).toBeVisible();
  // The queue opens the exhibitor straight on the KYC tab, with the documents to review.
  await expect(adminPage).toHaveURL(/\?tab=kyc$/);
  await expect(adminPage.getByRole("tab", { name: "KYC" })).toHaveAttribute("aria-selected", "true");
  await adminPage.getByRole("button", { name: "Start review" }).click();
  await expect(adminPage.getByText(/under review/i).first()).toBeVisible();
  // Every submitted document is approved individually; KYC becomes verified once the last one is.
  const approveButtons = adminPage.getByRole("button", { name: "Approve", exact: true });
  for (let remaining = 3; remaining > 0; remaining -= 1) {
    await expect(approveButtons).toHaveCount(remaining);
    await approveButtons.first().click();
    await expect(approveButtons).toHaveCount(remaining - 1);
  }
  await expect(adminPage.getByText("verified", { exact: false }).first()).toBeVisible();

  await page.reload();
  await expect(page.getByText("Exhibitor KYC").locator("xpath=..").getByText("Verified", { exact: true })).toBeVisible();
  await adminContext.close();
});
