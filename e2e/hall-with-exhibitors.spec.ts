import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { devices, expect, test, type Locator, type Page } from "@playwright/test";
import { markExhibitorKycVerified } from "./helpers/kyc";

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

/** How much of the drawn hall has the deep blue of a taken stall's floor (a restroom is a lighter blue): 0 to 1. */
async function blueShare(page: Page): Promise<number> {
  const { PNG } = await import("pngjs");
  const { data } = PNG.sync.read(await page.getByTestId("floor-plan-3d").locator("canvas").screenshot());
  let blue = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 2] - data[i + 1] > 40) blue += 1;
  return blue / (data.length / 4);
}

test.describe("A hall with exhibitors", () => {
  test.beforeEach(() => boothHall.createBoothHall());
  test.afterAll(() => boothHall.removeBoothHall());

  for (const size of ["phone", "small phone"]) test(`an exhibitor books a stall on a ${size}: applies, taps a stall on the map, pays and gets the entry QR code`, async ({ browser, browserName }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ ...phoneFor(browserName), ...(size === "small phone" ? { viewport: { width: 320, height: 568 } } : {}) });
    const page = await context.newPage();
    /** How far the furthest of these reaches past the right edge of the screen. */
    const pastTheEdge = (selector: string) => page.locator(selector).evaluateAll((all) => Math.max(0, ...all.map((one) => Math.round(one.getBoundingClientRect().right - window.innerWidth))));
    try {
      const email = `phone-booking-${randomUUID()}@example.com`;
      const signup = await page.request.post("/api/auth/signup", { data: { acceptedTerms: true, email, password: PASSWORD, fullName: "Phone Booking Exhibitor", userType: "exhibitor", companyName: "Phone Booking Exhibits" } });
      expect(signup.status(), await signup.text()).toBe(201);
      await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), (await signup.json()).token);
      await page.goto(`/exhibitor-dashboard/discover/${boothHall.EVENT_ID}`);
      await page.getByRole("button", { name: "Apply to exhibit" }).tap();
      await expect(page.getByText("Awaiting organizer approval")).toBeVisible();
      expect(await pastTheEdge('[id^="booking-"]')).toBe(0);

      await markExhibitorKycVerified(email);
      const organizer = await page.request.post("/api/auth/login", { data: { email: "org1.owner@eventpass.test", password: PASSWORD } });
      const headers = { Authorization: `Bearer ${(await organizer.json()).token}` };
      const card = page.locator('[id^="booking-"]');
      const participationId = (await card.getAttribute("id"))!.replace("booking-", "");
      const approval = await page.request.patch(`/api/exhibitions/${boothHall.EXHIBITION_ID}/exhibitors/${participationId}`, { headers, data: { status: "approved" } });
      expect(approval.status(), await approval.text()).toBe(200);
      await page.reload();

      await card.getByRole("button", { name: "Select stall" }).tap();
      const picker = page.getByRole("dialog", { name: "Choose a stall" });
      await picker.getByRole("button", { name: /^Stall R-4,/ }).tap();
      const reserve = picker.getByRole("button", { name: "Reserve this stall" });
      await expect(reserve).toBeInViewport({ ratio: 1 });
      // The stall stays on the screen above its details.
      const details = picker.getByRole("region", { name: "Stall R-4" });
      await expect
        .poll(async () => {
          const [stall, card, dialog] = await Promise.all([picker.getByRole("button", { name: /^Stall R-4,/ }).boundingBox(), details.boundingBox(), picker.boundingBox()]);
          return !!stall && !!card && !!dialog && stall.y >= dialog.y && stall.y + stall.height <= card.y;
        })
        .toBe(true);
      await reserve.tap();

      const booking = page.getByRole("dialog", { name: "Complete booking" });
      await expect(booking.getByText("R-4")).toBeVisible();
      const next = booking.getByRole("button", { name: "Continue", exact: true });
      await expect(next).toBeInViewport({ ratio: 1 });
      await next.tap();
      await expect(booking.getByText("Estimated total")).toBeVisible();
      await next.tap();
      const pay = booking.getByRole("button", { name: /^Pay ₹/ });
      await expect(pay).toBeInViewport({ ratio: 1 });
      await pay.tap();
      expect(await pastTheEdge('[role="dialog"] button')).toBe(0);
      await page.getByRole("button", { name: "Simulate Success" }).tap();
      await expect(page).toHaveURL(/\/confirmed$/);
      await expect(page.getByRole("img", { name: /qr/i })).toBeVisible();
      // Nothing lies over the code that is shown at the gate.
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      expect(await pastTheEdge("main img, main section")).toBe(0);
    } finally {
      await context.close();
    }
  });

  test("someone new applies from the event's exhibit page: signs up, comes back to it, and later sees where the application stands", async ({ browser, browserName }) => {
    const context = await browser.newContext(phoneFor(browserName));
    const page = await context.newPage();
    try {
      await page.goto(`/event/${boothHall.EVENT_ID}/exhibit`);
      await page.locator("#exhibitor-cta").getByRole("button", { name: "Apply to exhibit" }).tap();
      await expect(page).toHaveURL(/\/auth\?tab=signup&as=exhibitor/);
      await expect(page.getByRole("radio", { name: "Exhibitor" })).toBeChecked();
      await page.getByLabel("Full name").fill("Kavita Joshi");
      await page.getByLabel("Email", { exact: true }).fill(`new-exhibitor-${randomUUID()}@example.com`);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.getByLabel("Confirm password", { exact: true }).fill(PASSWORD);
      await page.getByLabel("Business name").fill("Joshi Ceramics");
      await page.getByLabel("Phone").fill("9876500011");
      await page.getByRole("checkbox").first().tap();
      await page.getByRole("button", { name: "Create account" }).tap();

      await expect(page).toHaveURL(new RegExp(`/event/${boothHall.EVENT_ID}/exhibit`));
      const box = page.locator("#exhibitor-cta");
      await box.getByRole("button", { name: "Apply to exhibit" }).tap();
      await expect(box).toContainText("Application sent");
      await page.reload();
      await expect(box).toContainText("Application sent");
      await expect(page.getByRole("button", { name: "Apply to exhibit" })).toHaveCount(0);
      await box.getByRole("link", { name: "Verify your business" }).tap();
      await expect(page).toHaveURL(/\/exhibitor-dashboard\/kyc/);
    } finally {
      await context.close();
    }
  });

  test("a visitor plans a route on a phone: opens a stall, gets directions, adds stops and ticks them off", async ({ browser, browserName }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext(phoneFor(browserName));
    const page = await context.newPage();
    try {
      await page.goto(`/event/${boothHall.EVENT_ID}#hall-map`);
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
    await page.goto(`/event/${boothHall.EVENT_ID}#hall-map`);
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

  for (const motion of ["reduce", "no-preference"] as const) test(`the 3D hall shows the colours of its stalls to someone ${motion === "reduce" ? "who switched motion off" : "who sees motion"}`, async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: motion });
    const page = await context.newPage();
    try {
      await page.goto(`/event/${boothHall.EVENT_ID}#hall-map`);
      await page.locator("#hall-map").getByRole("button", { name: "3D", exact: true }).click();
      await expect.poll(() => blueShare(page), { timeout: 20_000 }).toBeGreaterThan(0.0005);
    } finally {
      await context.close();
    }
  });

  test("a visitor zooms the hall with the wheel, two fingers and the keyboard: flat, in 3D and while walking", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(`/event/${boothHall.EVENT_ID}#hall-map`);
    const map = page.locator("#hall-map");
    const flat = map.getByRole("region", { name: /^Floor plan\. / }).or(map.getByLabel(/^Floor plan\. /)).first();
    await flat.scrollIntoViewIfNeeded();
    // The wheel only zooms once the page has come to rest.
    await page.waitForTimeout(600);
    const middle = async (target: Locator) => {
      const box = (await target.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const share = async () => Number((await map.getByText(/^\d+%$/).first().textContent())!.replace("%", ""));
    const start = await share();
    const at = await middle(flat);
    await page.mouse.move(at.x, at.y);
    const pageTop = () => page.evaluate(() => window.scrollY);
    const top = await pageTop();
    await page.mouse.wheel(0, -240);
    await expect.poll(share).toBeGreaterThan(start);
    await page.mouse.wheel(0, -240);
    expect(await pageTop()).toBe(top);

    // The mouse drags the plan, and letting go over a stall does not open it.
    const left = () => flat.evaluate((el) => el.scrollLeft + el.scrollTop);
    await expect.poll(left).toBeGreaterThan(0);
    const before = await left();
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y + 40, { steps: 4 });
    await page.mouse.up();
    expect(await left()).toBeLessThan(before);
    await expect(map.getByRole("heading", { name: /^Stall / })).toHaveCount(0);

    // Back at the whole plan the wheel belongs to the page again.
    for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 240);
    await expect.poll(share).toBe(start);
    // Firefox counts turns less than 1.5 s apart as one, and the first of them zoomed.
    await page.waitForTimeout(1700);
    await page.mouse.wheel(0, 240);
    await expect.poll(pageTop).toBeGreaterThan(top);

    await map.getByRole("button", { name: "3D", exact: true }).click();
    const hall = page.getByTestId("floor-plan-3d");
    await expect(hall.locator("canvas")).toBeVisible();
    const zoom = async () => Number(await hall.locator("[data-zoom]").getAttribute("data-zoom"));
    /** Two fingers on the picture, moved apart or together. */
    const pinch = (from: number, to: number) =>
      hall.locator("canvas").evaluate((canvas, [a, b]) => {
        const box = canvas.getBoundingClientRect();
        const finger = (type: string, id: number, away: number) =>
          canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", isPrimary: id === 11, buttons: 1, bubbles: true, cancelable: true, clientX: box.x + box.width / 2 + (id === 11 ? -away : away), clientY: box.y + box.height / 2 }));
        // Made-up fingers cannot be captured.
        canvas.setPointerCapture = () => undefined;
        canvas.releasePointerCapture = () => undefined;
        for (const id of [11, 12]) finger("pointerdown", id, a / 2);
        for (let step = 1; step <= 5; step += 1) for (const id of [11, 12]) finger("pointermove", id, (a + ((b - a) * step) / 5) / 2);
        for (const id of [11, 12]) finger("pointerup", id, b / 2);
      }, [from, to]);
    await hall.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.waitForTimeout(1500);
    // A phone held upright gets the whole hall too, without a press on Reset view.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    const narrow = await zoom();
    await map.getByRole("button", { name: "Reset view" }).click();
    await page.waitForTimeout(1500);
    expect(await zoom()).toBeCloseTo(narrow, 1);
    await page.setViewportSize(size);
    await hall.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.waitForTimeout(1000);
    const over = await middle(hall);
    await page.mouse.move(over.x, over.y);
    const whole = await zoom();
    await page.mouse.wheel(0, -360);
    await expect.poll(zoom).toBeGreaterThan(whole);

    await map.getByRole("button", { name: "Walk the aisles" }).click();
    await expect(map.getByRole("group", { name: "Walk controls" })).toBeVisible();
    await expect.poll(zoom).toBe(1);
    await hall.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.waitForTimeout(600);
    const inside = await middle(hall);
    await page.mouse.move(inside.x, inside.y);
    await page.mouse.wheel(0, -240);
    await expect.poll(zoom).toBeGreaterThan(1.2);
    await page.keyboard.press("0");
    await expect.poll(zoom).toBe(1);
    await pinch(60, 180);
    await expect.poll(zoom).toBeCloseTo(3, 1);
    await expect(map.getByRole("button", { name: "Stop walking" })).toBeVisible();
    await pinch(180, 40);
    await expect.poll(zoom).toBe(1);
    await map.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(zoom).toBeGreaterThan(1.2);
    await expect.poll(() => coloursIn(page), { timeout: 15_000 }).toBeGreaterThan(20);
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
    await page.goto(`/event/${boothHall.EVENT_ID}#hall-map`);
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
      await visitor.getByRole("button", { name: /^Open the hall map/ }).click();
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
