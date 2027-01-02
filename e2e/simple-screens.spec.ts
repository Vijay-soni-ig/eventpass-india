import { test, expect, type Page } from "@playwright/test";

// Long lists on a phone show three lines for each row and open when pressed; settings and support show one thing at a time.
const PASSWORD = "DevPassword123!";

async function signIn(page: Page, email: string) {
  const response = await page.request.post("/api/auth/login", { data: { email, password: PASSWORD } });
  expect(response.status(), await response.text()).toBe(200);
  const { token } = await response.json();
  await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
}

test.describe("Lists on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const { path, list } of [
    { path: "/platform/users", list: "Users" },
    { path: "/platform/organizers", list: "Organizers" },
    { path: "/platform/exhibitors", list: "Exhibitors" },
    { path: "/platform/visitors", list: "Visitors" },
  ]) {
    test(`${path} shows short rows that open the person`, async ({ page }) => {
      await signIn(page, "platform.admin@eventpass.test");
      await page.goto(path);
      const rows = page.getByRole("list", { name: list }).getByRole("listitem");
      await expect(rows.first()).toBeVisible();
      await expect(page.getByRole("table")).toHaveCount(0);
      expect((await rows.first().boundingBox())!.height).toBeLessThan(150);
      const link = rows.first().getByRole("link");
      const href = await link.getAttribute("href");
      await link.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`${href}$`));
    });
  }

  test("payments show the amount, and only paid ones offer a refund", async ({ page }) => {
    await signIn(page, "platform.admin@eventpass.test");
    const row = (id: string, amount: number, status: string) => ({ id, amount, currency: "INR", provider: "mock", status, createdAt: "2026-12-20T06:30:00.000Z", kind: "ticket", forName: `Event ${id}` });
    await page.route(/\/api\/platform\/payments\?/, (route) =>
      route.fulfill({ json: { payments: [row("A", 1499, "paid"), row("B", 0, "paid"), row("C", 500, "failed")], total: 3, page: 1, pageSize: 25 } }));
    await page.goto("/platform/payments");
    const rows = page.getByRole("list", { name: "Payments", exact: true }).getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("₹1,499");
    await expect(rows.nth(2)).toContainText("Failed");
    await expect(rows.getByRole("button", { name: /Refund/ })).toHaveCount(1);
    await expect(rows.nth(0).getByRole("button", { name: "Refund payment for Event A" })).toBeVisible();
  });
});

test("organizer settings show one part at a time, and payment links open Getting paid", async ({ page }) => {
  await signIn(page, "org1.owner@eventpass.test");
  await page.goto("/organizer/settings");
  await expect(page.getByLabel("Full name")).toBeVisible();
  await expect(page.getByLabel("Current password")).toHaveCount(0);

  await page.getByRole("tab", { name: "Security" }).click();
  await expect(page.getByLabel("Current password")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Current password")).toBeVisible();

  // The publish checklist links to the card itself.
  await page.goto("/organizer/settings#field-payment-account");
  await expect(page.getByRole("tab", { name: "Getting paid" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#field-payment-account")).toBeInViewport();
});

test("admin support has one row of choices and one New ticket button", async ({ page }) => {
  await signIn(page, "platform.admin@eventpass.test");
  await page.goto("/platform/support");
  const choices = page.getByRole("group", { name: "Which tickets" });
  await expect(choices.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  const asked = page.waitForRequest((request) => request.url().includes("/support") && request.url().includes("status=resolved"));
  await choices.getByRole("button", { name: /^Resolved/ }).click();
  await asked;
  await expect(page.getByRole("button", { name: "New ticket" })).toHaveCount(1);
});

test("the dashboard keeps four numbers, and Reports has the rest by subject", async ({ page }) => {
  await signIn(page, "platform.admin@eventpass.test");
  await page.goto("/platform");
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await page.getByRole("link", { name: "See all numbers in Reports" }).click();
  await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Organizers" }).click();
  await expect(page).toHaveURL(/tab=organizers/);
  await expect(page.getByRole("heading", { name: "Top organizers" })).toBeVisible();
});

test("pricing sits under For organizers in the footer", async ({ page }) => {
  await page.goto("/organizers");
  const column = page.getByRole("contentinfo").locator("div", { has: page.getByRole("heading", { name: "For organizers" }) }).last();
  await expect(column.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
  await expect(page.getByRole("heading", { name: "FAQs" })).toBeVisible();
});
