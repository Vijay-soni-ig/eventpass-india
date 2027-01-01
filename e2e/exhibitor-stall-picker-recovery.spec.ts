import { test, expect, type Page } from "@playwright/test";

const PASSWORD = "DevPassword123!";
const EXHIBITOR_EMAIL = "biz1.owner@eventpass.test";

async function loginAs(page: Page, email: string) {
  const response = await page.request.post("/api/auth/login", { data: { email, password: PASSWORD } });
  expect(response.ok(), `login failed for ${email}: ${await response.text()}`).toBeTruthy();
  const payload = await response.json();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
}

test.describe("Exhibitor stall picker recovery", () => {
  test("floor-plan failure is recoverable and does not hide the stall-list fallback", async ({ page }) => {
    await loginAs(page, EXHIBITOR_EMAIL);

    await page.route(/\/api\/exhibitor\/participations(\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          participations: [{
            id: "seed-participation-approved",
            exhibitionId: "seed-exhibition-1",
            status: "approved",
            boothNumber: null,
            stalls: [],
            exhibition: { id: "seed-exhibition-1", name: "E2E Stall Picker Exhibition", city: "Ahmedabad" },
          }],
        }),
      });
    });

    let floorPlanRequests = 0;
    let recovered = false;
    await page.route("**/api/exhibitor/participations/seed-participation-approved/floor-plans", async (route) => {
      floorPlanRequests += 1;
      // Fail until the test clicks "Try again": the number of automatic refreshes before that is an implementation detail.
      if (!recovered) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected floor-plan failure" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ floorPlans: [] }),
      });
    });

    await page.route("**/api/exhibitor/participations/seed-participation-approved/stalls", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          stalls: [{ id: "available-stall-e2e", code: "A-01", stallType: "standard", size: "3x3", zone: null, features: [], note: null, price: 5000, hall: null, heldForYou: false }],
        }),
      });
    });

    await page.goto("/exhibitor-dashboard/participations");
    await expect(page.getByRole("heading", { name: "My bookings" })).toBeVisible();
    await page.getByRole("button", { name: "Select stall" }).click();

    await expect(page.getByRole("heading", { name: "Couldn't load the floor plan" })).toBeVisible();
    await expect(page.getByText("No stalls available")).toHaveCount(0);
    recovered = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "Couldn't load the floor plan" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /A-01/ })).toBeVisible();
    expect(floorPlanRequests).toBeGreaterThanOrEqual(2);
  });

  test("paying in parts is never skipped while its answer is late or fails", async ({ page }) => {
    await loginAs(page, EXHIBITOR_EMAIL);
    const id = "seed-participation-plan-e2e";
    await page.route(/\/api\/exhibitor\/participations(\?.*)?$/, (route) => route.request().method() !== "GET" ? route.continue() : route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        participations: [{
          id,
          exhibitionId: "seed-exhibition-1",
          status: "stall_reserved",
          holdExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          stalls: [{ id: "plan-stall-e2e", code: "S-02", price: "1000", status: "reserved" }],
          exhibition: { id: "seed-exhibition-1", name: "E2E Payment Plan Exhibition", city: "Ahmedabad" },
        }],
      }),
    }));
    await page.route(`**/api/exhibitor/participations/${id}/add-ons`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ addOns: [] }) }));
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    let recovered = false;
    await page.route(`**/api/exhibitor/participations/${id}/payment-plan`, async (route) => {
      await answered;
      if (!recovered) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Injected plan failure" }) });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ plan: { total: 1000, missedRule: "RELEASE_KEEP_DEPOSIT", graceDays: 7, parts: [{ number: 0, amount: 300, dueOn: "2027-01-01" }, { number: 1, amount: 700, dueOn: "2027-02-01" }] } }),
      });
    });

    await page.goto("/exhibitor-dashboard/participations");
    await page.getByRole("button", { name: "Review booking" }).click();
    const dialog = page.getByRole("dialog", { name: "Complete booking" });
    const next = dialog.getByRole("button", { name: "Continue" });
    await next.click();
    await expect(dialog.getByText("Checking how you can pay...")).toBeVisible();
    await expect(next).toBeDisabled();

    answer();
    await expect(dialog.getByText("We couldn't check if you can pay in parts.")).toBeVisible();
    await expect(next).toBeEnabled();
    recovered = true;
    await dialog.getByRole("button", { name: "Try again" }).click();
    await dialog.getByText("Pay ₹300 now, the rest later").click();
    await expect(dialog.getByText("To pay now (before tax)")).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });

  test("payment settlement refreshes the exhibitor participation state from the server", async ({ page }) => {
    await loginAs(page, EXHIBITOR_EMAIL);

    let participationReads = 0;
    await page.route(/\/api\/exhibitor\/participations(\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      participationReads += 1;
      const status = participationReads === 1 ? "payment_pending" : "confirmed";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          participations: [{
            id: "seed-participation-payment-e2e",
            exhibitionId: "seed-exhibition-1",
            exhibitorBusinessId: "seed-exhibitor-business-1",
            status,
            boothNumber: "A-01",
            stalls: [{ id: "seed-stall-payment-e2e", code: "A-01", price: "5000", status: "reserved" }],
            exhibition: { id: "seed-exhibition-1", name: "E2E Payment State Exhibition", city: "Ahmedabad" },
          }],
        }),
      });
    });

    await page.route("**/api/exhibitor/participations/seed-participation-payment-e2e/payment", async (route) => {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          booking: { id: "booking-payment-e2e" },
          payment: { id: "payment-e2e", amount: "5000", currency: "INR", status: "pending" },
          order: { provider: "mock", providerOrderId: "mock-order-e2e" },
        }),
      });
    });

    await page.route("**/api/payments/payment-e2e/mock-complete", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          payment: { id: "payment-e2e", amount: "5000", currency: "INR", status: "paid" },
        }),
      });
    });

    await page.goto("/exhibitor-dashboard/participations");
    await expect(page.getByRole("heading", { name: "My bookings" })).toBeVisible();
    await expect(page.getByText("Your participation is not confirmed yet", { exact: false })).toBeVisible();

    await page.getByRole("button", { name: "Review booking & pay" }).click();
    await expect(page.getByRole("dialog", { name: "Complete booking" })).toBeVisible();
    await page.getByRole("button", { name: /^Pay ₹/ }).click();
    await expect(page.getByRole("heading", { name: "Test Payment Gateway" })).toBeVisible();
    await page.getByRole("button", { name: "Simulate Success" }).click();

    // A verified payment sends the exhibitor to the confirmation page and re-reads participations from the server.
    await expect(page).toHaveURL(/\/participations\/seed-participation-payment-e2e\/confirmed$/);
    expect(participationReads).toBeGreaterThanOrEqual(2);
  });

  test("sales ledger excludes unpaid attempts and subtracts partial refunds", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");

    await page.route(/\/api\/exhibitor\/participations\/payments(\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          summary: {
            currency: "INR",
            grossPaid: 10000,
            refundedAmount: 500,
            netSpend: 9500,
            pendingAmount: 5000,
            paidBookingCount: 2,
            pendingBookingCount: 1,
            failedBookingCount: 1,
            refundedBookingCount: 1,
          },
          bookings: [
            {
              id: "sales-created",
              amountPaid: "5000",
              paymentStatus: "created",
              createdAt: "2026-11-15T10:00:00.000Z",
              payment: { id: "pay-created", amount: "5000", currency: "INR", status: "created", refundedAmount: "0" },
              exhibition: { name: "Pending Expo" },
              stall: { code: "P-01" },
            },
            {
              id: "sales-paid",
              amountPaid: "8000",
              paymentStatus: "paid",
              createdAt: "2026-11-14T10:00:00.000Z",
              payment: { id: "pay-paid", amount: "8000", currency: "INR", status: "paid", refundedAmount: "0" },
              exhibition: { name: "Paid Expo" },
              stall: { code: "A-01" },
            },
            {
              id: "sales-partial",
              amountPaid: "2000",
              paymentStatus: "partially_refunded",
              createdAt: "2026-11-13T10:00:00.000Z",
              payment: { id: "pay-partial", amount: "2000", currency: "INR", status: "partially_refunded", refundedAmount: "500" },
              exhibition: { name: "Partial Refund Expo" },
              stall: { code: "B-01" },
            },
            {
              id: "sales-failed",
              amountPaid: "3000",
              paymentStatus: "failed",
              createdAt: "2026-11-12T10:00:00.000Z",
              payment: { id: "pay-failed", amount: "3000", currency: "INR", status: "failed", refundedAmount: "0" },
              exhibition: { name: "Failed Expo" },
              stall: { code: "F-01" },
            },
          ],
        }),
      });
    });

    await page.goto("/exhibitor-dashboard/sales");
    await expect(page.getByRole("heading", { name: "Sales", exact: true })).toBeVisible();
    await expect(page.getByText("Gross Paid")).toBeVisible();
    await expect(page.getByText("Net stall spend")).toBeVisible();
    await expect(page.getByText("₹10,000")).toBeVisible();
    await expect(page.getByText("₹9,500")).toBeVisible();
    await expect(page.getByText("₹500", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("₹5,000", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Pending Expo")).toBeVisible();
    await expect(page.getByText("(not collected)")).toHaveCount(2);
    await expect(page.getByText("Failed Expo")).toBeVisible();
    await expect(page.getByText("failed", { exact: true })).toBeVisible();
  });
  test("staff dashboard remains available without requesting finance-only stall payments", async ({ page }) => {
    await loginAs(page, "biz1.staff@eventpass.test");
    let paymentReads = 0;
    await page.route(/\/api\/exhibitor\/participations\/payments(\?.*)?$/, async (route) => {
      paymentReads += 1;
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: "Exhibitor payment access is restricted to owners and admins" }),
      });
    });

    await page.goto("/exhibitor-dashboard");
    await expect(page.getByText("Net stall spend")).toBeVisible();
    await expect(page.getByText("Owners and admins only", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Confirmed exhibitions", exact: true })).toBeVisible();
    await expect(page.getByText("Could not load your exhibitor dashboard. Your data has not been changed.")).toHaveCount(0);
    expect(paymentReads).toBe(0);
  });


  test("stall CSV export neutralizes formula-like values and preserves CSV quoting", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");

    await page.route(/\/api\/exhibitor\/participations(\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          participations: [{
            id: "csv-export-participation",
            exhibitionId: "csv-export-exhibition",
            status: "confirmed",
            stalls: [{
              id: "csv-export-stall",
              code: "A-01",
              stallType: "\t=1+1",
              size: '3x3, "premium"',
              price: "5000",
              status: "confirmed",
            }],
            exhibition: {
              id: "csv-export-exhibition",
              name: '=HYPERLINK("https://attacker.example")',
              city: "Ahmedabad",
            },
          }],
        }),
      });
    });

    await page.goto("/exhibitor-dashboard/stalls");
    await expect(page.getByRole("heading", { name: "Stalls", exact: true })).toBeVisible();

    // Export downloads the list of own stalls, so it is on that tab.
    await page.getByRole("tab", { name: /My stalls/ }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export" }).click(),
    ]);
    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();
    let csv = "";
    for await (const chunk of stream!) csv += String(chunk);

    expect(csv).toContain("\"'=HYPERLINK(\"\"https://attacker.example\"\")\"");
    expect(csv).toContain("\"'\t=1+1\"");
    expect(csv).toContain('"3x3, ""premium"""');
    expect(download.suggestedFilename()).toBe("exhibittix-stalls.csv");
  });

});
