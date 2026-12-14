import { test, expect, type Page } from "@playwright/test";

const PASSWORD = "DevPassword123!";

async function login(page: Page, email: string) {
  const response = await page.request.post("/api/auth/login", { data: { email, password: PASSWORD } });
  expect(response.ok()).toBeTruthy();
  const payload = await response.json();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
}

/** Empty space between the dashboard's content area and the page's own content, left and right. */
async function sideGaps(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector<HTMLElement>("#dashboard-main-content");
    if (!main) return null;
    const box = main.getBoundingClientRect();
    const style = getComputedStyle(main);
    const left = box.left + parseFloat(style.paddingLeft);
    const right = box.right - parseFloat(style.paddingRight) - (main.offsetWidth - main.clientWidth);
    let minLeft = Infinity;
    let maxRight = -Infinity;
    for (const el of main.querySelectorAll("h1,h2,input,textarea,select,table,button,form")) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      minLeft = Math.min(minLeft, r.left);
      maxRight = Math.max(maxRight, r.right);
    }
    return { left: minLeft - left, right: right - maxRight };
  });
}

// Pages that are forms or detail screens fill the dashboard like the listing screens do, instead of sitting in a
// narrow centred column with empty space on both sides.
/** `leftAligned`: a filter bar, then a list that may be empty. Nothing sits at the right edge when it is, so only the left edge is measured. */
const PAGES: Array<{ who: string; path: string; heading: string; leftAligned?: boolean }> = [
  { who: "org1.admin@eventpass.test", path: "/organizer/events/new", heading: "Create event" },
  { who: "org1.admin@eventpass.test", path: "/organizer/events", heading: "Events" },
  { who: "biz1.owner@eventpass.test", path: "/exhibitor-dashboard/exhibitions/new", heading: "List your exhibition" },
  { who: "platform.admin@eventpass.test", path: "/platform/settings", heading: "System settings" },
  { who: "platform.admin@eventpass.test", path: "/platform/plans", heading: "Plans" },
  { who: "platform.admin@eventpass.test", path: "/platform/purchases", heading: "Plan purchases", leftAligned: true },
  { who: "platform.admin@eventpass.test", path: "/platform/pricing", heading: "Fees & pricing" },
];

test.describe("Dashboard screens use the full width", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const { who, path, heading, leftAligned } of PAGES) {
    test(`${path} has no wide empty margins`, async ({ page }) => {
      await login(page, who);
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
      const gaps = await sideGaps(page);
      expect(gaps, "inside the dashboard layout").not.toBeNull();
      expect(gaps!.left).toBeLessThan(60);
      // The right edge can be empty on a short page; what must not happen is a capped column that leaves a wide strip.
      if (!leftAligned) expect(gaps!.right).toBeLessThan(60);
    });
  }
});
