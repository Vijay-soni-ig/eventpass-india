import { createRequire } from "node:module";
import { devices, expect, test, type Page } from "@playwright/test";

/**
 * The hall map with exhibitors on it, from both sides: visitors finding their way and exhibitors dressing their stall.
 * Runs in Chromium with the rest, and in Firefox and Safari's engine (WebKit) in the "hall-map-browsers" job.
 */
const boothHall = createRequire(import.meta.url)("./booth-hall-fixture.cjs") as {
  createBoothHall: () => Promise<void>;
  removeBoothHall: () => Promise<void>;
  EVENT_ID: string;
  EXHIBITION_ID: string;
  PARTICIPATION_ID: string;
};
const PASSWORD = "DevPassword123!";

/** The phone each engine is found on. Firefox cannot act as a phone here, so it gets the size and the touch screen. */
function phoneFor(browserName: string) {
  if (browserName === "webkit") return devices["iPhone 14"];
  if (browserName === "chromium") return devices["Pixel 7"];
  return { viewport: { width: 390, height: 844 }, hasTouch: true };
}

/** Colours in the drawn hall: a blank picture has one or two. */
async function coloursIn(page: Page): Promise<number> {
  const { PNG } = await import("pngjs");
  const png = PNG.sync.read(await page.getByTestId("floor-plan-3d").locator("canvas").screenshot());
  const seen = new Set<number>();
  for (let i = 0; i < png.data.length; i += 4 * 37) seen.add((png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2]);
  return seen.size;
}

test.describe("A hall with exhibitors", () => {
  test.beforeEach(() => boothHall.createBoothHall());
  test.afterAll(() => boothHall.removeBoothHall());

  test("a visitor plans a route on a phone: opens a stall, gets directions, adds stops and ticks them off", async ({ browser, browserName }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext(phoneFor(browserName));
    const page = await context.newPage();
    try {
      await page.goto(`/event/${boothHall.EVENT_ID}`);
      const map = page.locator("#hall-map");
      const stall = (code: string) => map.getByRole("button", { name: new RegExp(`^Stall ${code},`) });

      // A tap opens the stall and moves the map in on it, so the stall and what to do with it are on the screen together.
      await stall("R-3").tap();
      await expect(map.getByRole("heading", { name: "Stall R-3" })).toBeVisible();
      await expect(stall("R-3")).toBeInViewport();
      await expect(map.getByRole("button", { name: "Add to my route" })).toBeInViewport({ ratio: 1 });
      await map.getByRole("button", { name: "Add to my route" }).tap();
      await expect(map.getByRole("button", { name: "Remove from my route" })).toBeVisible();

      // Directions start at the entrance until the visitor says where they are.
      await map.getByRole("button", { name: "Directions", exact: true }).tap();
      const way = map.getByRole("region", { name: "Find your way" });
      await expect(way.getByText("To Aarohi Textiles (R-3)")).toBeVisible();
      await expect(way.getByText(/min walk \(\d+ m\)/)).toBeVisible();
      await expect(way.getByRole("listitem").first()).toBeVisible();

      // A second stop: the nearer one comes first in the walk.
      await stall("R-1").tap();
      await expect(map.getByRole("heading", { name: "Stall R-1" })).toBeVisible();
      await map.getByRole("button", { name: "Add to my route" }).tap();
      const route = map.getByRole("region", { name: "My route" });
      await expect(route.getByRole("heading", { name: "My route · 2 stops" })).toBeVisible();
      const next = route.getByRole("list", { name: "Stops to visit" }).getByRole("listitem");
      await expect(next).toHaveText([/R-1/, /R-3/]);

      // Ticked off, it moves to the visited stops and the walk goes on from there. All of it is there after a reload.
      await route.getByRole("checkbox", { name: "Visited stall R-1" }).tap();
      await expect(route.getByRole("status")).toHaveText("1 of 2 visited");
      await expect(next).toHaveText([/R-3/]);
      await page.reload();
      await expect(route.getByRole("status")).toHaveText("1 of 2 visited");
      await route.getByRole("button", { name: "Remove stall R-3 from my route" }).tap();
      await expect(route.getByRole("status")).toHaveText("Every stop visited.");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    } finally {
      await context.close();
    }
  });

  test("the hall is drawn in 3D, opens a stall by keyboard and walks to it", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(`/event/${boothHall.EVENT_ID}`);
    const map = page.locator("#hall-map");
    await map.getByRole("button", { name: "3D", exact: true }).click();
    await expect(page.getByTestId("floor-plan-3d").locator("canvas")).toBeVisible();
    await expect.poll(() => coloursIn(page), { timeout: 15_000 }).toBeGreaterThan(20);

    const list = map.getByRole("combobox", { name: "Stall to open" });
    await list.focus();
    await list.selectOption({ label: "R-3 \u00b7 Aarohi Textiles" });
    await map.getByRole("button", { name: "Open stall" }).press("Enter");
    await expect(map.getByRole("heading", { name: "Stall R-3" })).toBeVisible();
    // The focus goes along to the details, and back to the list when they are closed.
    await expect(map.getByRole("region", { name: "Stall R-3 details" })).toBeFocused();
    await map.getByRole("button", { name: "Close stall details" }).press("Enter");
    await expect(list).toBeFocused();
    await map.getByRole("button", { name: "Open stall" }).press("Enter");

    await map.getByRole("button", { name: "Directions", exact: true }).click();
    await map.getByRole("button", { name: "Walk there in 3D" }).click();
    await expect(map.getByRole("button", { name: "Stop walking" })).toBeVisible();
    await expect(map.getByRole("group", { name: "Walk controls" })).toBeVisible();
    await expect.poll(() => coloursIn(page), { timeout: 15_000 }).toBeGreaterThan(20);
    await page.keyboard.press("Escape");
    await expect(map.getByRole("button", { name: "Walk the aisles" })).toBeVisible();
  });

  test("a stall's own link shows the stall and its details together, on a computer and a phone, flat and in 3D", async ({ browser, browserName }) => {
    test.setTimeout(90_000);
    for (const device of [{ viewport: { width: 1366, height: 768 } }, phoneFor(browserName)]) {
      const context = await browser.newContext(device);
      const page = await context.newPage();
      try {
        const plans = await page.request.get(`/api/public/exhibitions/${boothHall.EXHIBITION_ID}/floor-plans`);
        const { floorPlans } = (await plans.json()) as { floorPlans: Array<{ objects: Array<{ stallId: string; stall: { code: string } }> }> };
        const stallId = floorPlans[0].objects.find((o) => o.stall.code === "R-1")!.stallId;
        await page.goto(`/event/${boothHall.EVENT_ID}?stall=${stallId}`);
        const map = page.locator("#hall-map");
        const card = map.getByRole("region", { name: "Stall R-1 details" });
        await expect(card).toBeInViewport();
        // Nothing lies over the stall: what is drawn at its middle is the stall itself, not the header or the card.
        const uncovered = () =>
          map.locator(`[data-stall-id="${stallId}"]`).evaluate((stall) => {
            const box = stall.getBoundingClientRect();
            const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return !!top && stall.contains(top);
          });
        await expect.poll(uncovered, { timeout: 10_000 }).toBe(true);

        // In 3D the camera puts the stall in the middle of the picture.
        await map.getByRole("button", { name: "3D", exact: true }).click();
        await expect(page.getByTestId("floor-plan-3d").locator("canvas")).toBeVisible();
        await page.reload();
        await expect(card).toBeInViewport();
        const middleFree = () =>
          page.getByTestId("floor-plan-3d").evaluate((plan) => {
            const box = plan.getBoundingClientRect();
            const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return !!top && plan.contains(top);
          });
        await expect.poll(middleFree, { timeout: 15_000 }).toBe(true);
      } finally {
        await context.close();
      }
    }
  });

  test("the code on a stall's sign opens the map with the visitor standing there", async ({ page }) => {
    const plans = await page.request.get(`/api/public/exhibitions/${boothHall.EXHIBITION_ID}/floor-plans`);
    const { floorPlans } = (await plans.json()) as { floorPlans: Array<{ objects: Array<{ stallId: string; stall: { code: string } }> }> };
    const stallId = floorPlans[0].objects.find((o) => o.stall.code === "R-2")!.stallId;
    await page.goto(`/event/${boothHall.EVENT_ID}?here=${stallId}`);
    const map = page.locator("#hall-map");
    const way = map.getByRole("region", { name: "Find your way" });
    await expect(way.getByRole("combobox", { name: "I am at" })).toContainText("R-2");
    await way.getByRole("button", { name: "Restrooms" }).click();
    await expect(way.getByText("To Restrooms", { exact: true })).toBeVisible();
    await expect(way.getByText(/min walk \(\d+ m\)/)).toBeVisible();
  });

  test("a hall map that does not load says so, and Try again brings it", async ({ page }) => {
    let refuse = true;
    await page.route(`**/api/public/exhibitions/${boothHall.EXHIBITION_ID}/floor-plans`, (route) =>
      refuse ? route.fulfill({ status: 429, json: { error: "Too many requests" } }) : route.continue()
    );
    await page.goto(`/event/${boothHall.EVENT_ID}`);
    const map = page.locator("#hall-map");
    await expect(map.getByText("Could not load the hall map")).toBeVisible();
    refuse = false;
    await map.getByRole("button", { name: "Try again" }).click();
    await expect(map.getByRole("button", { name: /^Stall R-1,/ })).toBeVisible();
    await expect(map.getByText("Could not load the hall map")).toHaveCount(0);
  });

  test("an exhibitor's booth design reaches visitors only after the organizer approves it", async ({ browser, playwright }, testInfo) => {
    test.setTimeout(90_000);
    const request = await playwright.request.newContext({ baseURL: testInfo.project.use.baseURL });
    const tokenOf = async (email: string) => {
      const response = await request.post("/api/auth/login", { data: { email, password: PASSWORD } });
      expect(response.ok()).toBeTruthy();
      return (await response.json()).token as string;
    };
    const [exhibitorToken, organizerToken] = [await tokenOf("biz1.owner@eventpass.test"), await tokenOf("org1.owner@eventpass.test")];
    await request.dispose();

    const signedIn = async (token: string) => {
      const context = await browser.newContext();
      await context.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
      return context.newPage();
    };
    const [exhibitor, organizer, visitor] = [await signedIn(exhibitorToken), await signedIn(organizerToken), await browser.newPage()];
    const atTheStall = visitor.locator("#hall-map").getByText("At the stall:");
    const openStall = async () => {
      await visitor.goto(`/event/${boothHall.EVENT_ID}`);
      await visitor.locator("#hall-map").getByRole("button", { name: /^Stall R-1,/ }).click();
      await expect(visitor.locator("#hall-map").getByRole("heading", { name: "Stall R-1" })).toBeVisible();
    };
    try {
      await exhibitor.goto(`/exhibitor-dashboard/participations/${boothHall.PARTICIPATION_ID}/booth`);
      await exhibitor.getByRole("radio", { name: "On the left" }).click();
      await exhibitor.getByLabel("Words on the banner").fill("Half price today");
      await exhibitor.getByRole("button", { name: "Send for approval" }).click();
      await expect(exhibitor.getByText("Waiting for approval", { exact: true })).toBeVisible();
      await openStall();
      await expect(atTheStall).toHaveCount(0);

      // Sent back: only with a note, which the exhibitor reads.
      const exhibitors = `/organizer/exhibitions/${boothHall.EXHIBITION_ID}/exhibitors`;
      await organizer.goto(exhibitors);
      await organizer.getByRole("button", { name: /^Review the design of Nimbus Robotics/ }).click();
      const dialog = organizer.getByRole("dialog");
      await dialog.getByRole("button", { name: "Ask for changes" }).click();
      await expect(dialog.getByRole("alert")).toHaveText(/Write what should change/);
      await dialog.getByLabel(/What should change/).fill("Please take the price off the banner.");
      await dialog.getByRole("button", { name: "Ask for changes" }).click();
      await expect(dialog).toHaveCount(0);

      await exhibitor.reload();
      await expect(exhibitor.getByText("Changes needed", { exact: true })).toBeVisible();
      await expect(exhibitor.getByText("Please take the price off the banner.")).toBeVisible();
      await exhibitor.getByLabel("Words on the banner").fill("Robot demo at 3 pm");
      await exhibitor.getByRole("button", { name: "Send for approval" }).click();
      await expect(exhibitor.getByText("Waiting for approval", { exact: true })).toBeVisible();

      // Approved: now visitors see it.
      await organizer.goto(exhibitors);
      await organizer.getByRole("button", { name: /^Review the design of Nimbus Robotics/ }).click();
      await dialog.getByRole("button", { name: "Approve" }).click();
      await expect(dialog).toHaveCount(0);
      await openStall();
      await expect(atTheStall).toHaveText("At the stall: \u201cRobot demo at 3 pm\u201d");
    } finally {
      await exhibitor.context().close();
      await organizer.context().close();
      await visitor.close();
    }
  });
});
