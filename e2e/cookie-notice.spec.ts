import { expect, test } from "@playwright/test";

// Automated browsers report navigator.webdriver = true and never see the notice; pretend to be a person here.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
});

test("analytics stay off until the visitor allows them, and declining is remembered", async ({ page }) => {
  const tagRequests: string[] = [];
  await page.route(/googletagmanager\.com/, (route) => {
    tagRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });

  await page.goto("/");
  const notice = page.getByRole("region", { name: "Analytics choice" });
  await expect(notice).toBeVisible();
  expect(tagRequests).toHaveLength(0);

  await notice.getByRole("button", { name: "No thanks" }).click();
  await expect(notice).toBeHidden();
  await page.reload();
  await expect(page.getByRole("region", { name: "Analytics choice" })).toHaveCount(0);
  expect(tagRequests).toHaveLength(0);
});

test("allowing analytics loads the tag, but never on a sign-in page", async ({ page }) => {
  const tagRequests: string[] = [];
  await page.route(/googletagmanager\.com/, (route) => {
    tagRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => tagRequests.length).toBeGreaterThan(0);

  tagRequests.length = 0;
  await page.goto("/auth");
  await page.waitForLoadState("networkidle");
  expect(tagRequests).toHaveLength(0);
});

test("Cookie settings in the footer lets the visitor change their mind", async ({ page }) => {
  const tagRequests: string[] = [];
  await page.route(/googletagmanager\.com/, (route) => {
    tagRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => tagRequests.length).toBeGreaterThan(0);

  await page.getByRole("contentinfo").getByRole("button", { name: "Cookie settings" }).click();
  const notice = page.getByRole("region", { name: "Analytics choice" });
  await expect(notice).toBeVisible();

  // Turning analytics off reloads the page so the tag that already ran is gone.
  tagRequests.length = 0;
  await Promise.all([page.waitForEvent("load"), notice.getByRole("button", { name: "No thanks" }).click()]);
  await expect(page.getByRole("region", { name: "Analytics choice" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(tagRequests).toHaveLength(0);
  expect(await page.evaluate(() => window.localStorage.getItem("exhibittix-analytics-consent"))).toBe("denied");
});
