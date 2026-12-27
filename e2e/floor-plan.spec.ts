import { createRequire } from "node:module";
import { test, expect, type Page } from "@playwright/test";
import { PNG } from "pngjs";

const { resetE2eFloorPlans } = createRequire(import.meta.url)("./reset-floor-plans.cjs") as {
  resetE2eFloorPlans: (exhibitionId: string) => Promise<number>;
};

const boothHall = createRequire(import.meta.url)("./booth-hall-fixture.cjs") as {
  createBoothHall: () => Promise<void>;
  removeBoothHall: () => Promise<void>;
  EVENT_ID: string;
  EXHIBITION_ID: string;
  PARTICIPATION_ID: string;
};

const EXHIBITION_ID = "seed-exhibition-1";
const EMAIL = "org1.owner@eventpass.test";
const PASSWORD = "DevPassword123!";
const BASE = `/api/exhibitions/${EXHIBITION_ID}`;

interface StallRow {
  id: string;
  code: string | null;
  status: "available" | "reserved" | "sold";
}

// Logging in is rate limited (20 per 15 minutes per IP) and the whole browser E2E job
// shares that budget, so this file logs in once and every test reuses the token.
let authToken = "";

async function login(page: Page): Promise<string> {
  await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), authToken);
  return authToken;
}

async function api<T = Record<string, unknown>>(page: Page, token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    data: body ? JSON.stringify(body) : undefined,
  });
  expect(response.ok(), `${method} ${path} -> ${response.status()} ${await response.text()}`).toBeTruthy();
  return (await response.json()) as T;
}

async function loadStalls(page: Page, token: string): Promise<StallRow[]> {
  const { exhibition } = await api<{ exhibition: { stalls: StallRow[] } }>(page, token, "GET", BASE);
  return exhibition.stalls;
}

async function createDraft(page: Page, token: string) {
  const { floorPlan } = await api<{ floorPlan: { id: string; version: number } }>(page, token, "POST", `${BASE}/floor-plan-layouts`, {
    name: `E2E ${Date.now()}`,
    canvasWidth: 1600,
    canvasHeight: 1000,
  });
  return floorPlan;
}

/** Builds and publishes a plan through the API: every stall in a grid, plus an entrance and a text label. */
async function publishedPlan(page: Page, token: string, stalls: StallRow[]) {
  const plan = await createDraft(page, token);
  const url = `${BASE}/floor-plan-layouts/${plan.id}`;
  await api(page, token, "POST", `${url}/objects/bulk`, {
    expectedVersion: plan.version,
    objects: stalls.map((s, i) => ({ stallId: s.id, x: 60 + (i % 4) * 170, y: 60 + Math.floor(i / 4) * 130, width: 130, height: 90 })),
  });
  await api(page, token, "POST", `${url}/elements/bulk`, {
    expectedVersion: plan.version + 1,
    elements: [
      { type: "entrance", label: "Main gate", x: 60, y: 800, width: 160, height: 50 },
      { type: "label", label: "Hall A", x: 800, y: 60, width: 220, height: 40 },
    ],
  });
  await api(page, token, "POST", `${url}/publish`, { expectedVersion: plan.version + 2 });
}

test.beforeAll(async ({ playwright }, testInfo) => {
  const context = await playwright.request.newContext({ baseURL: testInfo.project.use.baseURL });
  try {
    const response = await context.post("/api/auth/login", { data: { email: EMAIL, password: PASSWORD } });
    expect(response.ok()).toBeTruthy();
    authToken = (await response.json()).token;
    expect(authToken).toBeTruthy();
  } finally {
    await context.dispose();
  }
  await resetE2eFloorPlans(EXHIBITION_ID);
});

/** A one-page vector PDF built by hand: a hall outline and six stalls, optionally with their numbers printed as text. */
function stallPdf(withText: boolean): Buffer {
  let content = "1 w\n10 10 580 380 re S\n";
  for (let i = 0; i < 6; i += 1) {
    const x = 40 + (i % 3) * 180;
    const y = 250 - Math.floor(i / 3) * 110;
    content += `${x} ${y} 150 80 re S\n`;
    if (withText) content += `BT /F1 14 Tf ${x + 55} ${y + 35} Td (P${i + 1}) Tj ET\n`;
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** A two-page vector PDF: a cover page with only a line, then a page with six labelled stalls. */
function coverAndStallsPdf(): Buffer {
  const cover = "0.5 w 60 200 m 540 200 l S\n"; // a rule under a title: nothing stall-like
  let stalls = "";
  for (let i = 0; i < 6; i += 1) {
    const x = 40 + (i % 3) * 180;
    const y = 250 - Math.floor(i / 3) * 110;
    stalls += `${x} ${y} 150 80 re S\nBT /F1 14 Tf ${x + 55} ${y + 35} Td (H${i + 1}) Tj ET\n`;
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >>",
    `<< /Length ${cover.length} >>\nstream\n${cover}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>",
    `<< /Length ${stalls.length} >>\nstream\n${stalls}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** A plan picture, 800 x 400: a clean line drawing of eight outlined boxes on white, in two rows. */
function eightBoxesPng(): Buffer {
  const png = new PNG({ width: 800, height: 400 });
  png.data.fill(255);
  const ink = (x: number, y: number) => {
    const i = (y * 800 + x) * 4;
    png.data[i] = png.data[i + 1] = png.data[i + 2] = 0;
  };
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const x0 = 60 + col * 180;
      const y0 = 60 + row * 160;
      for (let t = 0; t < 3; t += 1) {
        for (let i = 0; i <= 140; i += 1) {
          ink(x0 + i, y0 + t);
          ink(x0 + i, y0 + 100 - t);
        }
        for (let j = 0; j <= 100; j += 1) {
          ink(x0 + t, y0 + j);
          ink(x0 + 140 - t, y0 + j);
        }
      }
    }
  }
  return PNG.sync.write(png);
}

test.describe("Floor plan", () => {
  test("organizer places stalls, adds plan elements, uses undo/redo and publishes", async ({ page }) => {
    test.setTimeout(120_000);
    const token = await login(page);
    const stalls = await loadStalls(page, token);
    const total = stalls.length;
    expect(total).toBeGreaterThan(2);
    await createDraft(page, token);

    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    const stallButtons = page.locator('[role="button"][aria-label^="Stall "]');
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });

    // Guided flow: no history yet, then place every stall in one step.
    await expect(undo).toBeDisabled();
    await page.getByRole("button", { name: `Place all (${total})` }).click();
    await expect(stallButtons).toHaveCount(total);
    await expect(page.getByText(`${total} of ${total} placed`)).toBeVisible();

    // Undo and redo a bulk placement.
    await undo.click();
    await expect(stallButtons).toHaveCount(0);
    await redo.click();
    await expect(stallButtons).toHaveCount(total);

    // Plan elements: add, edit, undo, redo.
    await page.getByRole("button", { name: "Add aisle", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Aisle" })).toBeVisible();
    const aisle = page.getByRole("button", { name: "Plan feature: aisle" });
    await expect(aisle).toBeVisible();
    await undo.click();
    await expect(aisle).toHaveCount(0);
    await redo.click();
    await expect(aisle).toBeVisible();

    await page.getByRole("button", { name: "Add text label", exact: true }).click();
    const text = page.locator("#element-text");
    await expect(text).toHaveValue("Label");
    await text.fill("Hall A");
    await text.blur();
    await expect(page.getByText("Hall A", { exact: true })).toBeVisible();

    // A label can't be left empty.
    await text.fill("");
    await text.blur();
    await expect(page.getByText("A text label needs some text").first()).toBeVisible();
    await expect(text).toHaveValue("Hall A");

    // Multi-select, align, undo.
    const lefts = () => stallButtons.evaluateAll((els) => els.map((el) => (el as HTMLElement).style.left));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Select all" }).click();
    await expect(page.getByText(`${total} stalls selected`)).toBeVisible();
    await page.getByRole("button", { name: "Align left" }).click();
    await expect.poll(async () => new Set(await lefts()).size).toBe(1);
    await undo.click();
    await expect.poll(async () => new Set(await lefts()).size).toBeGreaterThan(1);
    await page.keyboard.press("Escape");

    // Everything survives a reload.
    await page.reload();
    await expect(stallButtons).toHaveCount(total);
    await expect(page.getByText("Hall A", { exact: true })).toBeVisible();
    await expect(aisle).toBeVisible();
    await expect(undo).toBeDisabled();

    // Publish locks the plan.
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("button", { name: "Publish plan", exact: true }).click();
    await expect(page.getByText("Floor plan published").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Add aisle" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit plan" })).toBeVisible();

    // Editing a published plan copies it, elements included, into a new draft.
    await page.getByRole("button", { name: "Edit plan" }).click();
    await expect(page.getByText(/Draft created/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeEnabled();
    await expect(stallButtons).toHaveCount(total);
    await expect(page.getByRole("button", { name: "Plan feature: aisle" })).toBeVisible();
    await expect(undo).toBeDisabled();
  });

  test("visitors see the published plan with elements, price view, filters and stall details", async ({ page, browser }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const stalls = await loadStalls(page, token);
    const total = stalls.length;
    const booked = stalls.filter((s) => s.status !== "available").length;
    const available = stalls.filter((s) => s.status === "available");
    expect(available.length).toBeGreaterThan(0);
    await publishedPlan(page, token, stalls);

    const visitor = await browser.newPage();
    try {
      await visitor.goto(`/exhibition/${EXHIBITION_ID}/exhibit`);
      const summary = visitor.getByTestId("floor-plan-summary");
      await expect(summary).toBeVisible();
      await expect(summary).toHaveText(`${total} stalls · ${Math.round((booked / total) * 100)}% booked`);

      // Plan elements are drawn, and are not interactive.
      await expect(visitor.getByText("Main gate", { exact: true })).toBeVisible();
      await expect(visitor.getByText("Hall A", { exact: true })).toBeVisible();
      await expect(visitor.locator('[aria-hidden="true"]').getByText("Hall A", { exact: true })).toHaveCount(1);

      // Price view and filters.
      await visitor.getByRole("button", { name: "Price", exact: true }).click();
      await expect(visitor.getByLabel("Price scale")).toBeVisible();
      await visitor.getByRole("switch", { name: "Available only" }).click();
      await expect(summary).toContainText(`${available.length} of ${total} stalls shown`);
      await visitor.getByRole("button", { name: "Clear filters" }).click();
      await expect(summary).toHaveText(`${total} stalls · ${Math.round((booked / total) * 100)}% booked`);

      // Zoom controls work and the plan stays inside the page.
      // (the venue map above has its own Leaflet "Zoom in", so scope to the plan's toolbar)
      const toolbar = visitor.locator("div.flex.items-center.justify-end").filter({ has: visitor.locator("span.tabular-nums") }).first();
      const zoomLevel = toolbar.locator("span.tabular-nums");
      const before = parseInt((await zoomLevel.innerText()).replace("%", ""), 10);
      await toolbar.getByRole("button", { name: "Zoom in" }).click();
      await expect.poll(async () => parseInt((await zoomLevel.innerText()).replace("%", ""), 10)).toBeGreaterThan(before);
      expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();

      // Tapping an available stall shows its details; the stall still sits on top of the elements.
      await visitor.getByRole("button", { name: new RegExp(`^Stall ${available[0].code}`) }).click();
      await expect(visitor.getByText("per event")).toBeVisible();
      // ...with where it sits in the hall, estimated from the plan, one press away so the map stays in view.
      await visitor.getByRole("button", { name: "Details", exact: true }).click();
      const location = visitor.getByRole("region", { name: "Location" });
      await expect(location).toBeVisible();
      await expect(location.getByText("Passing visitors", { exact: true })).toBeVisible();
      await expect(location.getByRole("progressbar")).toBeVisible();
    } finally {
      await visitor.close();
    }
  });

  test("the published plan opens as a 3D hall, finds a stall there, walks the aisles and switches back to 2D", async ({ page, browser }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const stalls = await loadStalls(page, token);
    const available = stalls.filter((s) => s.status === "available" && s.code);
    expect(available.length).toBeGreaterThan(0);
    await publishedPlan(page, token, stalls);

    const visitor = await browser.newPage();
    try {
      await visitor.goto(`/exhibition/${EXHIBITION_ID}/exhibit`);
      await expect(visitor.getByTestId("floor-plan-summary")).toBeVisible();
      const webgl = await visitor.evaluate(() => !!document.createElement("canvas").getContext("webgl"));
      test.skip(!webgl, "This browser cannot draw WebGL, so the 3D switch is not offered.");

      const plan = visitor.getByRole("group", { name: "Show the plan as" });
      await plan.getByRole("button", { name: "3D", exact: true }).click();
      await expect(plan.getByRole("button", { name: "3D", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(visitor.getByTestId("floor-plan-3d").locator("canvas")).toBeVisible();
      await expect(visitor.getByRole("button", { name: "Reset view" })).toBeVisible();
      const zoom = visitor.getByTestId("floor-plan-3d").getByRole("group", { name: "Zoom" });
      await zoom.getByRole("button", { name: "Zoom in" }).click();
      await zoom.getByRole("button", { name: "Zoom out" }).click();

      // The choice is remembered: the map opens in 3D again.
      await visitor.reload();
      await expect(plan.getByRole("button", { name: "3D", exact: true })).toHaveAttribute("aria-pressed", "true");
      await visitor.getByTestId("floor-plan-3d").scrollIntoViewIfNeeded();
      await expect(visitor.getByTestId("floor-plan-3d").locator("canvas")).toBeVisible();

      // Search works the same in 3D: the stall opens and the camera flies to it.
      await visitor.getByPlaceholder(/Stall or company/).fill(available[0].code!);
      await visitor.keyboard.press("Enter");
      await expect(visitor.getByText("per event")).toBeVisible();
      await visitor.getByRole("button", { name: "Reset view" }).click();

      // Walk the aisles at eye height: the walk buttons appear, Esc brings the overview back.
      await visitor.getByRole("button", { name: "Walk the aisles" }).click();
      await expect(visitor.getByRole("button", { name: "Stop walking" })).toBeVisible();
      await expect(visitor.getByRole("group", { name: "Walk controls" }).getByRole("button", { name: "Walk forward" })).toBeVisible();
      await visitor.keyboard.press("ArrowUp");
      await visitor.keyboard.press("Escape");
      await expect(visitor.getByRole("button", { name: "Walk the aisles" })).toBeVisible();
      await expect(visitor.getByRole("button", { name: "Walk forward" })).toHaveCount(0);

      // A phone short of memory can take the graphics away for good: the flat map comes back, and 3D can be tried again.
      await visitor.getByTestId("floor-plan-3d").locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
        (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension("WEBGL_lose_context")?.loseContext();
      });
      await expect(visitor.getByText("This device stopped the 3D view. Here is the flat map.")).toBeVisible({ timeout: 10_000 });
      await expect(visitor.getByTestId("floor-plan-3d")).toHaveCount(0);
      await plan.getByRole("button", { name: "3D", exact: true }).click();
      await expect(visitor.getByTestId("floor-plan-3d").locator("canvas")).toBeVisible();

      await plan.getByRole("button", { name: "2D", exact: true }).click();
      await expect(visitor.getByTestId("floor-plan-3d")).toHaveCount(0);
      await expect(visitor.getByRole("button", { name: "Zoom in" }).last()).toBeVisible();
    } finally {
      await visitor.close();
    }
  });

  test("a visitor finds a company or stall number from the hall map, in whichever hall it is", async ({ page }) => {
    // Who is where is made up here (two halls, three exhibitors), so the test does not depend on sold stalls in the seed.
    const hall = (name: string, stalls: Array<[code: string, company: string | null]>) => ({
      id: `e2e-plan-${name}`,
      hall: { id: `e2e-${name}`, name },
      name,
      canvasWidth: 1000,
      canvasHeight: 600,
      backgroundUrl: null,
      publishedAt: new Date().toISOString(),
      elements: [],
      objects: stalls.map(([code, company], i) => ({
        id: `e2e-object-${code}`,
        stallId: `e2e-stall-${code}`,
        x: 60 + i * 250,
        y: 60,
        width: 180,
        height: 120,
        rotation: 0,
        zIndex: i,
        labelVisible: true,
        stall: { id: `e2e-stall-${code}`, code, stallType: "standard", price: 1000, status: company ? "sold" : "available", ...(company ? { exhibitor: { name: company, logoUrl: null, verified: true, products: `${company.split(" ")[1]}, Spare parts`, directory: { id: "e2e-directory", tagline: "Made in India", website: "https://example.com" } } } : {}) },
      })),
    });
    await page.route(`**/api/public/exhibitions/${EXHIBITION_ID}/floor-plans`, (route) =>
      route.fulfill({ json: { floorPlans: [hall("North Hall", [["N-1", "Acme Foods"], ["N-2", null]]), hall("South Hall", [["S-7", "Zenith Robotics"], ["S-8", "Acme Tools"]])] } })
    );

    await page.goto(`/exhibition/${EXHIBITION_ID}`);
    const map = page.locator("#hall-map");
    await expect(map.getByRole("heading", { name: "Hall map" })).toBeVisible();
    const find = map.getByRole("combobox", { name: "Find a company, product or stall on the map" });

    // By company: every match, with its stall and hall. Choosing one opens the other hall on that stall.
    await find.click();
    const box = page.getByPlaceholder("Company, product or stall number");
    await box.fill("acme");
    await expect(page.getByRole("option")).toHaveCount(2);
    await box.fill("zenith");
    await expect(page.getByRole("option")).toHaveText(/Zenith Robotics.*S-7 · South Hall/);
    await page.keyboard.press("Enter");
    await expect(map.getByRole("tab", { name: "South Hall" })).toHaveAttribute("aria-selected", "true");
    await expect(map.getByRole("heading", { name: "Stall S-7" })).toBeVisible();
    await expect(map.getByRole("button", { name: "Stall S-7, Zenith Robotics" })).toHaveAttribute("aria-pressed", "true");

    // By stall number, typed without its dash, back in the first hall.
    await find.click();
    await box.fill("n1");
    await page.keyboard.press("Enter");
    await expect(map.getByRole("tab", { name: "North Hall" })).toHaveAttribute("aria-selected", "true");
    await expect(map.getByRole("heading", { name: "Stall N-1" })).toBeVisible();

    // The same search again after switching halls by hand goes back to the stall's hall.
    await map.getByRole("tab", { name: "South Hall" }).click();
    await find.click();
    await box.fill("n1");
    await page.keyboard.press("Enter");
    await expect(map.getByRole("tab", { name: "North Hall" })).toHaveAttribute("aria-selected", "true");
    await expect(map.getByRole("heading", { name: "Stall N-1" })).toBeVisible();

    // By what they exhibit.
    await find.click();
    await box.fill("spare parts");
    await expect(page.getByRole("option")).toHaveCount(3);
    await box.fill("nobody here");
    await expect(page.getByText("No exhibitor, product or stall like that.")).toBeVisible();

    // A stall's own link opens its hall with the stall selected, and the stall can be shared from there.
    await page.goto(`/exhibition/${EXHIBITION_ID}?stall=e2e-stall-S-7`);
    await expect(map.getByRole("tab", { name: "South Hall" })).toHaveAttribute("aria-selected", "true");
    await expect(map.getByRole("heading", { name: "Stall S-7" })).toBeVisible();
    await expect(map.getByRole("button", { name: "Share this stall" })).toBeVisible();
    await expect(map.getByText("Robotics, Spare parts")).toBeVisible();
    await expect(map.getByRole("img", { name: "Verified exhibitor" })).toBeVisible();
    await expect(map.getByRole("link", { name: "Website" })).toHaveAttribute("href", "https://example.com");

    // Full screen: the map fills the window, the details stay on it, Esc closes the search list first and then full screen.
    await map.getByRole("button", { name: "Full screen", exact: true }).click();
    const full = page.getByRole("dialog", { name: "Hall map, full screen" });
    await expect(full).toBeVisible();
    const area = await full.boundingBox();
    expect(area).toEqual({ x: 0, y: 0, ...page.viewportSize()! });
    await expect(full.getByRole("heading", { name: "Stall S-7" })).toBeInViewport();
    await full.getByRole("combobox", { name: "Find a company, product or stall on the map" }).click();
    await expect(box).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
    await expect(full).toBeVisible();
    await full.getByRole("button", { name: "Close stall details" }).click();
    await expect(full.getByRole("heading", { name: "Stall S-7" })).toBeHidden();
    // Tapping a stall keeps the way out on screen.
    await full.getByRole("button", { name: "Stall S-7, Zenith Robotics" }).click();
    await expect(full.getByRole("heading", { name: "Stall S-7" })).toBeInViewport();
    await expect(full.getByRole("button", { name: "Close full screen" })).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(full).toBeHidden();
    await expect(map.getByRole("button", { name: "Full screen", exact: true })).toBeVisible();
  });

  test("the organizer's live map shows visitor activity: plain while it loads, then the busiest and quiet stalls", async ({ page }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const stalls = await loadStalls(page, token);
    const coded = stalls.filter((s) => s.code);
    expect(coded.length).toBeGreaterThan(1);
    await publishedPlan(page, token, stalls);

    // The scan counts are made up here so the lists are known; the first answer waits until the loading state is seen.
    const hot = coded[0];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${BASE}/live-leads`, async (route) => {
      await gate;
      await route.fulfill({ json: { stalls: [{ stallId: hot.id, last15: 2, last60: 5 }], asOf: new Date().toISOString() } });
    });

    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan?view=live`);
    const colourBy = page.getByRole("group", { name: "Colour the map by" });
    await colourBy.getByRole("button", { name: "Visitor activity" }).click();
    await expect(colourBy.getByRole("button", { name: "Visitor activity" })).toHaveAttribute("aria-pressed", "true");

    // Until the counts arrive the map does not claim a quiet hall.
    await expect(page.getByRole("status").filter({ hasText: "Loading visitor activity..." })).toBeVisible();
    await expect(page.getByLabel("Activity scale")).toHaveCount(0);

    release();
    await expect(page.getByLabel("Activity scale")).toBeVisible();
    const aside = page.getByRole("complementary", { name: "Visitor activity" });
    await expect(aside.getByRole("heading", { name: "Busiest in the last hour" })).toBeVisible();
    await expect(aside.getByRole("listitem").filter({ hasText: hot.code! }).first()).toContainText("5 scans");
    await expect(aside.getByRole("heading", { name: "Quiet in the last hour" })).toBeVisible();

    await colourBy.getByRole("button", { name: "Status" }).click();
    await expect(page.getByRole("complementary", { name: "Latest booking activity" })).toBeVisible();
  });

  test("an exhibition can be split into halls: each hall has its own plan and visitors get a tab per hall", async ({ page, browser }) => {
    test.setTimeout(120_000);
    const token = await login(page);
    const stalls = await loadStalls(page, token);
    await publishedPlan(page, token, stalls); // the first hall ("Main Hall") with every seeded stall

    // A second hall with two brand-new stalls, created and placed in one step.
    const { hall } = await api<{ hall: { id: string } }>(page, token, "POST", `${BASE}/halls`, { name: "E2E Hall B" });
    const { floorPlan } = await api<{ floorPlan: { id: string; version: number } }>(page, token, "POST", `${BASE}/floor-plan-layouts`, {
      hallId: hall.id,
      name: "E2E Hall B plan",
      canvasWidth: 1000,
      canvasHeight: 600,
    });
    await api(page, token, "POST", `${BASE}/floor-plan-layouts/${floorPlan.id}/generate-stalls`, {
      expectedVersion: floorPlan.version,
      prefix: "E2E-",
      startNumber: 1,
      padding: 2,
      count: 2,
      stallType: "standard",
      price: 6500,
      x: 40,
      y: 40,
      width: 120,
      height: 80,
      columns: 2,
      gap: 20,
    });

    // A stall is in one hall at a time: a seeded stall (already in Main Hall) can't also go in
    // Hall B. Checked while Hall B's plan is still a draft, so it is the hall rule that refuses.
    const refused = await page.request.fetch(`${BASE}/floor-plan-layouts/${floorPlan.id}/objects`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      data: JSON.stringify({ expectedVersion: floorPlan.version + 1, stallId: stalls[0].id, x: 400, y: 400, width: 80, height: 60 }),
    });
    expect(refused.status()).toBe(409);
    expect((await refused.json()).code).toBe("STALL_IN_OTHER_HALL");

    await api(page, token, "POST", `${BASE}/floor-plan-layouts/${floorPlan.id}/publish`, { expectedVersion: floorPlan.version + 1 });

    // Organizer: a tab per hall, and each hall counts only the stalls it can use.
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await expect(page.getByRole("tab", { name: /^Main Hall/ })).toBeVisible();
    await page.getByRole("tab", { name: /^E2E Hall B/ }).click();
    await expect(page.getByText(`2 of 2 placed (${stalls.length} in other halls)`)).toBeVisible();
    await expect(page.locator('[role="button"][aria-label^="Stall E2E-"]')).toHaveCount(2);
    await page.getByRole("tab", { name: /^Main Hall/ }).click();
    await expect(page.getByText(`${stalls.length} of ${stalls.length} placed (2 in other halls)`)).toBeVisible();

    // Visitors: tabs appear because there is more than one hall.
    const visitor = await browser.newPage();
    try {
      await visitor.goto(`/exhibition/${EXHIBITION_ID}/exhibit`);
      const mainTab = visitor.getByRole("tab", { name: /^Main Hall/ });
      const hallBTab = visitor.getByRole("tab", { name: /^E2E Hall B/ });
      await expect(mainTab).toBeVisible();
      await expect(hallBTab).toContainText("2 available");
      await expect(visitor.getByTestId("floor-plan-summary")).toContainText(`${stalls.length} stalls`);
      await hallBTab.click();
      await expect(visitor.locator('button[aria-label^="Stall E2E-"]')).toHaveCount(2);
      await expect(visitor.getByTestId("floor-plan-summary")).toHaveText("2 stalls · 0% booked");
    } finally {
      await visitor.close();
    }
  });
  test("Place all and Place step around aisles and labels instead of landing on them", async ({ page }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const plan = await createDraft(page, token);
    // A full-width aisle across the top and a label right below it: exactly where new stalls would go by default.
    await api(page, token, "POST", `${BASE}/floor-plan-layouts/${plan.id}/elements/bulk`, {
      expectedVersion: plan.version,
      elements: [
        { type: "aisle", x: 0, y: 0, width: 1600, height: 120 },
        { type: "label", label: "Hall A", x: 20, y: 140, width: 300, height: 40 },
      ],
    });

    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    const stallButtons = page.locator('[role="button"][aria-label^="Stall "]');
    const placeAll = page.getByRole("button", { name: /^Place all \(\d+\)$/ });
    await expect(placeAll).toBeVisible();
    const total = Number(/\((\d+)\)/.exec(await placeAll.innerText())![1]);
    expect(total).toBeGreaterThan(1);

    /** Every stall box and element box on the canvas, in canvas units. */
    const overlaps = () =>
      page.evaluate(() => {
        const box = (el: Element) => {
          const e = el as HTMLElement;
          return { x: parseFloat(e.style.left), y: parseFloat(e.style.top), w: parseFloat(e.style.width), h: parseFloat(e.style.height) };
        };
        const stalls = Array.from(document.querySelectorAll('[role="button"][aria-label^="Stall "]')).map(box);
        const features = Array.from(document.querySelectorAll('[aria-label^="Plan feature"]')).map(box);
        const hit = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        return {
          onFeature: stalls.filter((s) => features.some((f) => hit(s, f))).length,
          onStall: stalls.filter((s, i) => stalls.some((o, j) => i !== j && hit(s, o))).length,
          outside: stalls.filter((s) => s.x < 0 || s.y < 0 || s.x + s.w > 1600 || s.y + s.h > 1000).length,
          count: stalls.length,
        };
      });

    await placeAll.click();
    await expect(stallButtons).toHaveCount(total);
    expect(await overlaps()).toEqual({ onFeature: 0, onStall: 0, outside: 0, count: total });

    // Take one off and put it back with the single Place button: it must also find a free spot.
    await stallButtons.first().focus();
    await page.keyboard.press("Delete");
    await expect(stallButtons).toHaveCount(total - 1);
    await page.getByRole("button", { name: "Place", exact: true }).first().click();
    await expect(stallButtons).toHaveCount(total);
    expect(await overlaps()).toEqual({ onFeature: 0, onStall: 0, outside: 0, count: total });
  });
  test("plan elements can be selected together, moved, aligned and removed as one step", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1500, height: 1200 });
    const token = await login(page);
    const plan = await createDraft(page, token);
    const planUrl = `${BASE}/floor-plan-layouts/${plan.id}`;
    // Four pillars scattered over an empty area (no stalls there), so a selection box picks elements.
    await api(page, token, "POST", `${planUrl}/elements/bulk`, {
      expectedVersion: plan.version,
      elements: [
        { type: "pillar", x: 100, y: 500, width: 36, height: 36 },
        { type: "pillar", x: 330, y: 560, width: 36, height: 36 },
        { type: "pillar", x: 600, y: 470, width: 36, height: 36 },
        { type: "pillar", x: 900, y: 590, width: 36, height: 36 },
      ],
    });
    const serverState = async () => {
      const detail = await api<{ floorPlan: { version: number }; elements: Array<{ id: string; x: string; y: string }> }>(page, token, "GET", planUrl);
      return { version: detail.floorPlan.version, elements: detail.elements.map((e) => ({ id: e.id, x: Number(e.x), y: Number(e.y) })).sort((a, b) => a.id.localeCompare(b.id)) };
    };

    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    const pillars = page.getByRole("button", { name: "Plan feature: pillar" });
    await expect(pillars).toHaveCount(4);
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const canvas = page.locator("div.relative.bg-card.border").first();
    /** Canvas units to screen pixels, measured fresh (the canvas rescales when the layout changes). */
    const screen = async (x: number, y: number) => {
      const box = (await canvas.boundingBox())!;
      return { x: box.x + (x * box.width) / 1600, y: box.y + (y * box.width) / 1600 };
    };
    const xs = () => pillars.evaluateAll((els) => els.map((el) => parseFloat((el as HTMLElement).style.left)));

    // A selection box over the pillars selects exactly them, and only elements.
    const from = await screen(60, 440);
    const to = await screen(1000, 650);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText("4 plan elements selected")).toBeVisible();

    // Dragging one moves all four: one request, one version bump.
    const before = await serverState();
    const grab = (await pillars.first().boundingBox())!;
    const target = await screen(0, 0);
    const shifted = await screen(120, 80);
    await page.mouse.move(grab.x + 4, grab.y + 4);
    await page.mouse.down();
    await page.mouse.move(grab.x + 4 + (shifted.x - target.x), grab.y + 4 + (shifted.y - target.y), { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await serverState()).version).toBe(before.version + 1);
    const moved = await serverState();
    for (const element of moved.elements) {
      const original = before.elements.find((e) => e.id === element.id)!;
      expect(Math.abs(element.x - original.x - 120)).toBeLessThan(3);
      expect(Math.abs(element.y - original.y - 80)).toBeLessThan(3);
    }

    // One undo puts all four back (and clears the selection).
    await expect(undo).toHaveAttribute("title", /Move 4 plan elements/);
    await undo.click();
    await expect.poll(async () => JSON.stringify((await serverState()).elements)).toBe(JSON.stringify(before.elements));
    await expect(page.getByText("4 plan elements selected")).toHaveCount(0);

    // Re-select, then align left: every selected element ends up at one x.
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText("4 plan elements selected")).toBeVisible();
    await page.getByRole("button", { name: "Align left" }).click();
    await expect.poll(async () => new Set(await xs()).size).toBe(1);

    // Remove all four in one step; one undo brings back the same elements under the same ids.
    await page.getByRole("button", { name: "Remove 4 from plan" }).click();
    await expect(pillars).toHaveCount(0);
    expect((await serverState()).elements).toHaveLength(0);
    await undo.click();
    await expect(pillars).toHaveCount(4);
    expect((await serverState()).elements.map((e) => e.id)).toEqual(before.elements.map((e) => e.id));
  });
  test("Undo pressed while an edit is still being saved undoes that edit, not an earlier one", async ({ page }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    await createDraft(page, token);

    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    const stallButtons = page.locator('[role="button"][aria-label^="Stall "]');
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    const placeAll = page.getByRole("button", { name: /^Place all \(\d+\)$/ });
    await expect(placeAll).toBeVisible();
    const total = Number(/\((\d+)\)/.exec(await placeAll.innerText())![1]);
    await placeAll.click();
    await expect(stallButtons).toHaveCount(total);
    await expect(undo).toHaveAttribute("title", /Place \d+ stalls/);

    const lefts = () => stallButtons.evaluateAll((els) => els.map((el) => (el as HTMLElement).style.left));
    await page.getByRole("button", { name: "Select all" }).click();
    await expect(page.getByText(`${total} stalls selected`)).toBeVisible();

    // Make the save slow, so Undo is pressed while "Align left" is still on its way to the server.
    // An edit only enters the undo history once saved; Undo used to pick the previous entry here.
    await page.route("**/objects/bulk-update", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.getByRole("button", { name: "Align left" }).click();
    await expect.poll(async () => new Set(await lefts()).size).toBe(1); // the screen already shows it aligned
    await undo.click(); // ...but the save has not finished

    // The align is what gets undone: the stalls spread out again and none of them disappear.
    await expect.poll(async () => new Set(await lefts()).size, { timeout: 15_000 }).toBeGreaterThan(1);
    await expect(stallButtons).toHaveCount(total);
    // The earlier "Place all" is still the next thing to undo, and the align can be redone.
    await expect(undo).toHaveAttribute("title", /Place \d+ stalls/);
    await expect(redo).toHaveAttribute("title", /Align left/);
  });

  test("On a phone, plan elements are edited from a list and quick successive edits all save", async ({ page }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const plan = await createDraft(page, token);
    const url = `${BASE}/floor-plan-layouts/${plan.id}`;
    await api(page, token, "POST", `${url}/elements/bulk`, {
      expectedVersion: plan.version,
      elements: [
        { type: "aisle", x: 100, y: 500, width: 400, height: 40 },
        { type: "label", label: "Zone C", x: 900, y: 700, width: 200, height: 40 },
      ],
    });
    // The API sends numeric columns as strings.
    const serverElements = async () =>
      (await api<{ elements: { type: string; x: string; width: string; rotation: string }[] }>(page, token, "GET", url)).elements.map((e) => ({
        type: e.type,
        x: Number(e.x),
        width: Number(e.width),
        rotation: Number(e.rotation),
      }));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await expect(page.getByRole("heading", { name: "Plan elements (2)" })).toBeVisible();

    // Move the aisle from its form, then undo it.
    const aisleRow = page.getByRole("button", { name: /^Aisle/ });
    await aisleRow.click();
    await expect(aisleRow).toHaveAttribute("aria-expanded", "true");
    await page.locator("#element-x").fill("250");
    await page.locator("#element-x").blur();
    await expect.poll(async () => (await serverElements()).find((e) => e.type === "aisle")?.x).toBe(250);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(async () => (await serverElements()).find((e) => e.type === "aisle")?.x).toBe(100);

    // Two fields edited back to back, with the first save slowed down so the second starts while it is
    // still in flight. Both must land: the second used to go out with a stale version and be rejected.
    await page.getByRole("button", { name: /^Text label/ }).click();
    await page.route("**/elements/bulk-update", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.continue();
    });
    await page.locator("#element-width").fill("300");
    await page.locator("#element-width").blur();
    await page.locator("#element-rotation").fill("30");
    await page.locator("#element-rotation").blur();
    await expect
      .poll(async () => {
        const label = (await serverElements()).find((e) => e.type === "label");
        return `${label?.width}/${label?.rotation}`;
      }, { timeout: 15_000 })
      .toBe("300/30");
    await page.unroute("**/elements/bulk-update");

    // A new element from the palette opens its form.
    await page.getByRole("button", { name: "Add pillar", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Plan elements (3)" })).toBeVisible();
    await expect(page.locator("#element-x")).toBeVisible();
  });

  test("organizer draws a stall on the plan and it becomes a real stall", async ({ page }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const plan = await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);

    await page.getByRole("button", { name: "Draw stall" }).click();
    const canvas = page.locator("div.cursor-crosshair").first();
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + 40, box!.y + 40);
    await page.mouse.down();
    await page.mouse.move(box!.x + 100, box!.y + 70, { steps: 4 });
    await page.mouse.move(box!.x + 180, box!.y + 110, { steps: 4 });
    await page.mouse.up();

    await expect(page.getByText("New stall", { exact: true })).toBeVisible();
    await page.getByLabel("Stall code").fill("E2E-DRAW-1");
    await page.getByLabel("Price (\u20b9)").fill("9000");
    await page.getByRole("button", { name: "Create stall" }).click();
    await expect(page.getByRole("button", { name: "Stall E2E-DRAW-1" })).toBeVisible();

    // It is a real stall on this plan, available and priced, not just a shape.
    const stalls = await loadStalls(page, token);
    expect(stalls.find((s) => s.code === "E2E-DRAW-1")?.status).toBe("available");
    const detail = await api<{ objects: unknown[] }>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
    expect(detail.objects).toHaveLength(1);

    // The next drawn stall suggests the next code and keeps the price.
    await page.mouse.move(box!.x + 300, box!.y + 40);
    await page.mouse.down();
    await page.mouse.move(box!.x + 400, box!.y + 110, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByLabel("Stall code")).toHaveValue("E2E-DRAW-2");
    await expect(page.getByLabel("Price (\u20b9)")).toHaveValue("9000");
    // A code already in use cannot be created.
    await page.getByLabel("Stall code").fill("e2e-draw-1");
    await expect(page.getByText(/already exists/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Create stall" })).toBeDisabled();
  });

  test("organizer imports stalls from an SVG plan: labels become codes, clashes block the import", async ({ page }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const plan = await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);

    const stall = (i: number, y: number) => `<rect x="${60 + i * 120}" y="${y}" width="100" height="60"/>`;
    const label = (i: number, y: number, text: string) => `<text x="${90 + i * 120}" y="${y + 35}">${text}</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400">
      <g id="walls"><rect x="10" y="10" width="780" height="380"/></g>
      <g id="stalls">${stall(0, 60)}${stall(1, 60)}${stall(2, 60)}${stall(0, 240)}${stall(1, 240)}</g>
      <g id="furniture"><rect x="640" y="250" width="60" height="40"/></g>
      <g id="labels">${label(0, 60, "E2E-I1")}${label(1, 60, "E2E-I2")}${label(2, 60, "E2E-I3")}${label(0, 240, "E2E-I4")}${label(1, 240, "E2E-I5")}</g>
    </svg>`;

    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
    await expect(page.getByText("Which layers hold the stalls?")).toBeVisible();

    // The stall layer is chosen, the hall outline is not offered as a stall, labels became codes.
    await expect(page.getByRole("button", { name: "stalls (5)" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "furniture (1)" })).toHaveAttribute("aria-pressed", "false");
    const codes = page.getByLabel("Stall code");
    await expect(codes).toHaveCount(5);
    const values = await codes.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
    expect(values.filter((v) => v.startsWith("E2E-I")).sort()).toEqual(["E2E-I1", "E2E-I2", "E2E-I3", "E2E-I4", "E2E-I5"]);

    // A price is required, and a clashing code blocks the import.
    const create = page.getByRole("button", { name: /^Create 5 stalls/ });
    await expect(page.getByText("Enter a price (0 or more) for the imported stalls.")).toBeVisible();
    await expect(create).toBeDisabled();
    await page.getByLabel("Price for all (\u20b9)").fill("12000");
    await expect(create).toBeEnabled();
    await codes.nth(1).fill(values[0]);
    await expect(page.getByText(/Fix 1 stall code/)).toBeVisible();
    await expect(create).toBeDisabled();
    // The one to fix can be singled out, and stays listed while its code is being typed.
    await page.getByRole("button", { name: "Show the 1 to fix" }).click();
    await expect(codes).toHaveCount(1);
    await codes.first().fill("E2E-I9");
    await expect(codes).toHaveCount(1);
    await page.getByRole("button", { name: "Show all stalls" }).click();
    await expect(codes).toHaveCount(5);
    await codes.nth(1).fill(values[1]);
    await expect(create).toBeEnabled();

    await create.click();
    await expect(page.getByRole("button", { name: "Stall E2E-I1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stall E2E-I4" })).toBeVisible();
    // The imported stalls are selected as a group, ready to be moved together.
    await expect(page.getByText("5 stalls selected")).toBeVisible();

    // All five are real stalls on this plan.
    const detail = await api<{ objects: unknown[] }>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
    expect(detail.objects).toHaveLength(5);
    const created = (await loadStalls(page, token)).filter((s) => (s.code ?? "").startsWith("E2E-I"));
    expect(created.map((s) => s.status)).toEqual(["available", "available", "available", "available", "available"]);
  });

  test("a plan image import shows the picture under the detected stalls, with their codes", async ({ page }) => {
    const token = await login(page);
    await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);

    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: eightBoxesPng() });
    await expect(page.getByLabel("Stall code")).toHaveCount(8);
    // A picture has one layer, so there is nothing to choose; its numbers are read without being asked.
    await expect(page.getByText("Which layers hold the stalls?")).toHaveCount(0);
    await expect(page.getByText(/No stall numbers were found in the picture/)).toBeVisible({ timeout: 60_000 });

    // The plan picture sits under the boxes and every box shows its code, so a wrong box can be spotted.
    const preview = page.getByRole("img", { name: /Preview of 8 stalls to import/ });
    await expect(preview.locator("image")).toHaveCount(1);
    await expect(preview.locator("text")).toHaveCount(8);
    // Clicking a box on the preview goes to that stall in the list, ready to be renamed; nothing is unticked by it.
    const lastBox = preview.locator("rect").last();
    await lastBox.click();
    await expect(page.getByLabel("Stall code").last()).toBeFocused();
    await page.keyboard.press("Enter"); // ends the renaming, does not create the import
    await expect(page.getByText(/8 of 8 stalls selected/)).toBeVisible();
    // The preview can be enlarged and put back.
    const widthOf = () => preview.evaluate((svg) => svg.getBoundingClientRect().width);
    const fitted = await widthOf();
    await page.getByRole("button", { name: "Zoom in the preview" }).click();
    await expect.poll(widthOf).toBeGreaterThan(fitted * 1.3);
    await page.getByRole("button", { name: "Fit", exact: true }).click();
    await expect.poll(async () => Math.abs((await widthOf()) - fitted)).toBeLessThan(2);
    await page.getByRole("checkbox", { name: /^Import stall/ }).first().click();
    await expect(page.getByText(/7 of 8 stalls selected/)).toBeVisible();
    await page.getByRole("button", { name: "Untick all" }).click();
    await expect(page.getByText(/0 of 8 stalls selected/)).toBeVisible();
    await page.getByRole("button", { name: "Tick all", exact: true }).click();
    await expect(page.getByText(/8 of 8 stalls selected/)).toBeVisible();
    // Stalls without a number take the chosen prefix and first number, row by row.
    await page.getByLabel("Code prefix").fill("Z-");
    await page.getByLabel("First number").fill("50");
    const names = await page.getByLabel("Stall code").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    expect(names).toEqual(["Z-050", "Z-051", "Z-052", "Z-053", "Z-054", "Z-055", "Z-056", "Z-057"]);
    // The dialog ends where its content ends: the tick boxes' hidden inputs must not add blank space to scroll through.
    const blank = await page.getByRole("dialog").evaluate((dialog) => dialog.scrollHeight - (dialog.querySelector("form") as HTMLElement).offsetHeight);
    expect(blank).toBeLessThan(100);
    // A small picture (this one is 800 px wide) is flagged: printed numbers on it are often too small to read.
    await expect(page.getByText(/This picture is small \(800 x 400 px\)/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  test("an imported picture can become the plan background, and Undo still takes the stalls back", async ({ page }) => {
    test.setTimeout(90_000);
    const token = await login(page);
    const plan = await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.png", mimeType: "image/png", buffer: eightBoxesPng() });
    await expect(page.getByLabel("Stall code")).toHaveCount(8);
    const background = page.getByRole("checkbox", { name: "Also use this picture as the plan background" });
    await expect(background).not.toBeChecked(); // uploading the picture is the organizer's choice
    await background.click();
    await page.getByLabel("Code prefix").fill("E2E-BG-");
    await page.getByLabel("Price for all (\u20b9)").fill("5000");
    // Create waits until the automatic number reading has ended.
    const create = page.getByRole("button", { name: "Create 8 stalls" });
    await expect(create).toBeEnabled({ timeout: 60_000 });
    await create.click();
    await expect(page.getByRole("heading", { name: "8 stalls selected" })).toBeVisible({ timeout: 30_000 });

    type Detail = { floorPlan: { backgroundUrl: string | null }; objects: unknown[] };
    const detail = await api<Detail>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
    expect(detail.floorPlan.backgroundUrl).toBeTruthy();
    expect(detail.objects).toHaveLength(8);

    await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Undone: 8 stalls removed. The new background stays.")).toBeVisible();
    const after = await api<Detail>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
    expect(after.objects).toHaveLength(0);
  });

  test("a PDF plan is read from its drawing: exact stalls and the printed numbers as codes", async ({ page }) => {
    const token = await login(page);
    await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);

    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: stallPdf(true) });

    await expect(page.getByText(/Stalls were read from the PDF's own drawing/)).toBeVisible({ timeout: 30_000 });
    const codes = page.getByLabel("Stall code");
    await expect(codes).toHaveCount(6);
    await expect(codes.nth(0)).toHaveValue(/^P[1-6]$/);
    const values = await codes.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value).sort());
    expect(values).toEqual(["P1", "P2", "P3", "P4", "P5", "P6"]);
    // The numbers came from the PDF's text, so there is no need to offer reading them from the picture.
    await expect(page.getByText("Stall numbers", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  test("a PDF without text for its numbers offers to read them from the picture", async ({ page }) => {
    const token = await login(page);
    await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: stallPdf(false) });
    await expect(page.getByText(/Stalls were read from the PDF's own drawing/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("Stall code")).toHaveCount(6);
    await expect(page.getByText("Stall numbers", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  test("a PDF whose first page has no stalls lets the organizer choose another page", async ({ page }) => {
    const token = await login(page);
    await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: coverAndStallsPdf() });

    await expect(page.getByText(/No stalls were detected on page 1/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/This PDF has 2 pages/)).toBeVisible();
    await page.locator("#import-pdf-page").click();
    await page.getByRole("option", { name: "Page 2" }).click();

    await expect(page.getByLabel("Stall code")).toHaveCount(6, { timeout: 30_000 });
    const values = await page.getByLabel("Stall code").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value).sort());
    expect(values).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"]);
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  test("a plan sized in millimetres fills in the real stall size on its own", async ({ page }) => {
    const token = await login(page);
    await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    // 3 m x 3 m stalls in a 12 m x 6 m hall: the SVG says it is 12000 mm wide over a 12000 unit viewBox.
    let rects = "";
    for (let i = 0; i < 6; i += 1) rects += `<rect x="${500 + (i % 3) * 3500}" y="${500 + Math.floor(i / 3) * 3000}" width="3000" height="2500" fill="none" stroke="black"/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="12000mm" height="6000mm" viewBox="0 0 12000 6000">${rects}</svg>`;
    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
    await expect(page.getByLabel("Stall code")).toHaveCount(6);
    await expect(page.locator("#import-size")).toHaveValue("2.5");
    await expect(page.getByText(/This size comes from the units stated in the file/)).toBeVisible();
    await expect(page.getByText(/for example 2\.5 x 3 m/)).toBeVisible();
    await expect(page.getByText(/The plan's scale is set from them too/)).toBeVisible();
    // The same field takes one label for every stall instead.
    await page.locator("#import-size").fill("3x3 m");
    await expect(page.getByText('Every stall is labelled "3x3 m".')).toBeVisible();
    // Choosing another file keeps what was typed.
    await page.locator("#import-file").setInputFiles({ name: "plan-2.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
    await expect(page.getByText("plan-2.svg")).toBeVisible();
    await expect(page.locator("#import-size")).toHaveValue("3x3 m");
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  test("stalls generated in a grid are selected so they can be moved together", async ({ page }) => {
    const token = await login(page);
    await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Generate stalls" }).click();
    await page.locator("#gen-prefix").fill("E2E-G-"); // E2E- codes are removed at the start of the next run
    await page.locator("#gen-count").fill("4");
    await page.locator("#gen-columns").fill("2");
    await page.locator("#gen-price").fill("5000");
    await page.getByRole("button", { name: "Create 4 stalls" }).click();
    await expect(page.getByText("4 stalls selected")).toBeVisible({ timeout: 30_000 });
  });

  test("an import that lands on stalls already on the plan says so, and can be fitted into the free space", async ({ page }) => {
    const token = await login(page);
    const plan = await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    // Fill the plan with a generated grid first, then import over it.
    await page.getByRole("button", { name: "Generate stalls" }).click();
    await page.locator("#gen-prefix").fill("E2E-O-");
    await page.locator("#gen-count").fill("6");
    await page.locator("#gen-columns").fill("3");
    await page.locator("#gen-price").fill("5000");
    await page.getByRole("button", { name: "Create 6 stalls" }).click();
    await expect(page.getByText("6 stalls selected")).toBeVisible({ timeout: 30_000 });

    let rects = "";
    for (let i = 0; i < 6; i += 1) rects += `<rect x="${20 + (i % 3) * 120}" y="${20 + Math.floor(i / 3) * 90}" width="100" height="70" fill="none" stroke="black"/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">${rects}</svg>`;
    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
    await expect(page.getByLabel("Stall code")).toHaveCount(6);
    await expect(page.getByText(/of the selected stalls would sit on top of stalls already on this plan/)).toBeVisible();

    // They can be left out in one go ...
    await page.getByRole("button", { name: /^Leave out the \d+ that overlap$/ }).click();
    await expect(page.getByText(/would sit on top of stalls already on this plan/)).toHaveCount(0);
    await page.getByRole("button", { name: "Tick all", exact: true }).click();
    // ... or fitted into the free area instead: the warning goes, and the stalls created do not overlap the ones already there.
    await page.getByLabel("Code prefix").fill("E2E-F-");
    await page.getByRole("button", { name: "Fit into free space" }).click();
    await expect(page.getByText(/Fitted into the free area of the plan/)).toBeVisible();
    await expect(page.getByText(/would sit on top of stalls already on this plan/)).toHaveCount(0);
    await page.getByLabel("Price for all (₹)").fill("7000");
    await page.getByRole("button", { name: /^Create 6 stalls/ }).click();
    await expect(page.getByRole("heading", { name: "6 stalls selected" })).toBeVisible({ timeout: 30_000 });
    const loaded = await api<{ objects: Array<{ x: string | number; y: string | number; width: string | number; height: string | number }> }>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
    // The API returns decimals as strings.
    const detail = { objects: loaded.objects.map((o) => ({ x: Number(o.x), y: Number(o.y), width: Number(o.width), height: Number(o.height) })) };
    expect(detail.objects).toHaveLength(12);
    for (let i = 0; i < detail.objects.length; i += 1) {
      for (let j = i + 1; j < detail.objects.length; j += 1) {
        const a = detail.objects[i];
        const b = detail.objects[j];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(overlapX > 1 && overlapY > 1, `stalls ${i} and ${j} overlap`).toBe(false);
      }
    }
  });

  test("fitting an import into free space keeps clear of an aisle", async ({ page }) => {
    const token = await login(page);
    const plan = await createDraft(page, token);
    const detailUrl = `${BASE}/floor-plan-layouts/${plan.id}`;
    const before = await api<{ floorPlan: { version: number; canvasWidth: string | number; canvasHeight: string | number } }>(page, token, "GET", detailUrl);
    const canvas = { width: Number(before.floorPlan.canvasWidth), height: Number(before.floorPlan.canvasHeight) };
    const aisle = { x: 0, y: Math.round(canvas.height / 2) - 20, width: canvas.width, height: 40 };
    await api(page, token, "POST", `${detailUrl}/elements/bulk`, { expectedVersion: before.floorPlan.version, elements: [{ type: "aisle", ...aisle }] });
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);

    let rects = "";
    for (let i = 0; i < 9; i += 1) rects += `<rect x="${20 + (i % 3) * 120}" y="${20 + Math.floor(i / 3) * 90}" width="100" height="70" fill="none" stroke="black"/>`;
    await page.getByRole("button", { name: "Import plan file" }).click();
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">${rects}</svg>`) });
    await expect(page.getByText(/would sit on top of stalls, aisles or other items already on this plan/)).toBeVisible();
    await page.getByRole("button", { name: "Fit into free space" }).click();
    await page.getByLabel("Code prefix").fill("E2E-A-");
    await page.getByLabel("Price for all (\u20b9)").fill("5000");
    await page.getByRole("button", { name: "Create 9 stalls" }).click();
    await expect(page.getByRole("heading", { name: "9 stalls selected" })).toBeVisible({ timeout: 30_000 });
    const detail = await api<{ objects: Array<{ y: string | number; height: string | number }> }>(page, token, "GET", detailUrl);
    expect(detail.objects).toHaveLength(9);
    for (const o of detail.objects) expect(Number(o.y) + Number(o.height) <= aisle.y || Number(o.y) >= aisle.y + aisle.height).toBe(true);
  });

  test("Undo after an import removes exactly those stalls", async ({ page }) => {
    const token = await login(page);
    const plan = await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Import plan file" }).click();
    let rects = "";
    for (let i = 0; i < 4; i += 1) rects += `<rect x="${20 + i * 120}" y="20" width="100" height="70" fill="none" stroke="black"/><text x="${60 + i * 120}" y="60">E2E-U${i + 1}</text>`;
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 120">${rects}</svg>`) });
    await expect(page.getByLabel("Stall code")).toHaveCount(4);
    await page.getByLabel("Price for all (\u20b9)").fill("5000");
    await page.getByRole("button", { name: "Create 4 stalls" }).click();
    await expect(page.getByRole("heading", { name: "4 stalls selected" })).toBeVisible({ timeout: 30_000 });

    // The message offers Undo; using it removes the four stalls from the plan and the stall list.
    await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Undone: 4 stalls removed.")).toBeVisible();
    const detail = await api<{ objects: unknown[] }>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
    expect(detail.objects).toHaveLength(0);
    expect((await loadStalls(page, token)).filter((s) => (s.code ?? "").startsWith("E2E-U"))).toHaveLength(0);
  });

  test("dragging over boxes in the import numbers and prices them together", async ({ page }) => {
    const token = await login(page);
    const plan = await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Import plan file" }).click();
    let rects = "";
    for (let i = 0; i < 6; i += 1) rects += `<rect x="${20 + (i % 3) * 120}" y="${20 + Math.floor(i / 3) * 90}" width="100" height="70" fill="none" stroke="black"/>`;
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">${rects}</svg>`) });
    await expect(page.getByLabel("Stall code")).toHaveCount(6);
    await page.getByLabel("Code prefix").fill("E2E-N-");
    await page.getByLabel("Price for all (\u20b9)").fill("5000");

    // Drag from above the first box of the top row to inside the last one.
    const boxes = page.getByRole("img", { name: /Preview of 6 stalls to import/ }).locator("[data-box]");
    await boxes.nth(0).scrollIntoViewIfNeeded();
    const from = (await boxes.nth(0).boundingBox())!;
    const to = (await boxes.nth(2).boundingBox())!;
    await page.mouse.move(from.x + 3, from.y + 3);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
    await page.mouse.up();
    const group = page.getByRole("group", { name: "Selected group" });
    await expect(group.getByText("Group of 3 stalls")).toBeVisible();

    await group.getByLabel("Number them from").fill("E2E-N101");
    await group.getByRole("button", { name: "Number in order" }).click();
    await group.getByLabel("Price (\u20b9)").fill("9000");
    await group.getByLabel("Price (\u20b9)").press("Enter"); // applies the price, does not create the stalls
    await expect(page.getByRole("dialog").getByText("\u20b99,000")).toHaveCount(3);
    await page.getByRole("button", { name: "Create 6 stalls" }).click();
    await expect(page.getByRole("heading", { name: "6 stalls selected" })).toBeVisible({ timeout: 30_000 });

    const { exhibition } = await api<{ exhibition: { stalls: Array<{ code: string | null; price: string | number }> } }>(page, token, "GET", BASE);
    const prices = Object.fromEntries(exhibition.stalls.filter((s) => (s.code ?? "").startsWith("E2E-N")).map((s) => [s.code, Number(s.price)]));
    expect(Object.keys(prices)).toHaveLength(6);
    expect([prices["E2E-N101"], prices["E2E-N102"], prices["E2E-N103"]]).toEqual([9000, 9000, 9000]);
    expect(Object.values(prices).filter((p) => p === 5000)).toHaveLength(3);
    expect((await api<{ objects: unknown[] }>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`)).objects).toHaveLength(6);
  });

  test("an import uses the stalls that exist again: placed, left alone or moved, and Undo puts them back", async ({ page }) => {
    const token = await login(page);
    const plan = await createDraft(page, token);
    const planUrl = `${BASE}/floor-plan-layouts/${plan.id}`;
    const drawn = await api<{ stallIds: string[] }>(page, token, "POST", `${planUrl}/draw-stalls`, {
      expectedVersion: plan.version,
      stalls: [{ code: "E2E-R1", stallType: "standard", price: 5000, x: 900, y: 900, width: 60, height: 40 }],
    });
    await api(page, token, "POST", `${BASE}/stalls`, { code: "E2E-R2", stallType: "premium", price: 7777 });
    const unplaced = (await loadStalls(page, token)).find((s) => s.code === "E2E-R2")!;
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Import plan file" }).click();
    let rects = "";
    for (let i = 0; i < 3; i += 1) rects += `<rect x="${20 + i * 120}" y="20" width="100" height="70" fill="none" stroke="black"/><text x="${60 + i * 120}" y="60">E2E-R${i + 1}</text>`;
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 120">${rects}</svg>`) });

    // R1 is on this plan and stays, R2 is in the stall list and is placed, R3 is new.
    await expect(page.getByText("1 stall will be created and 1 placed")).toBeVisible();
    await expect(page.getByText("Stays where it is")).toBeVisible();
    await expect(page.getByText("Existing stall, placed here")).toBeVisible();
    await page.getByLabel("Price for all (\u20b9)").fill("5000");
    await expect(page.getByRole("button", { name: "Create 1, place 1", exact: true })).toBeEnabled();
    await page.getByRole("checkbox", { name: "Move the 1 already on this plan to where the file shows it" }).click();
    await page.getByRole("button", { name: "Create 1, place 1, move 1" }).click();
    await expect(page.getByRole("heading", { name: "3 stalls selected" })).toBeVisible({ timeout: 30_000 });

    type Detail = { objects: Array<{ stallId: string; x: string | number }> };
    const after = await api<Detail>(page, token, "GET", planUrl);
    expect(after.objects).toHaveLength(3);
    expect(Number(after.objects.find((o) => o.stallId === drawn.stallIds[0])!.x)).toBeLessThan(900);
    expect(after.objects.some((o) => o.stallId === unplaced.id)).toBe(true);

    await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Undone: 1 stall removed, 1 existing taken off the plan, 1 moved back.")).toBeVisible();
    const undone = await api<Detail>(page, token, "GET", planUrl);
    expect(undone.objects.map((o) => [o.stallId, Number(o.x)])).toEqual([[drawn.stallIds[0], 900]]);
    const codes = (await loadStalls(page, token)).map((s) => s.code);
    expect(codes).toContain("E2E-R2");
    expect(codes).not.toContain("E2E-R3");
  });

  test("Undo after an import is refused once the plan has changed", async ({ page }) => {
    const token = await login(page);
    const plan = await createDraft(page, token);
    await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
    await page.getByRole("button", { name: "Import plan file" }).click();
    let rects = "";
    for (let i = 0; i < 3; i += 1) rects += `<rect x="${20 + i * 120}" y="20" width="100" height="70" fill="none" stroke="black"/><text x="${60 + i * 120}" y="60">E2E-V${i + 1}</text>`;
    await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 120">${rects}</svg>`) });
    await expect(page.getByLabel("Stall code")).toHaveCount(3);
    await page.getByLabel("Price for all (\u20b9)").fill("5000");
    await page.getByRole("button", { name: "Create 3 stalls" }).click();
    await expect(page.getByRole("heading", { name: "3 stalls selected" })).toBeVisible({ timeout: 30_000 });

    // Something else changes the plan before Undo is used (here: another stall is drawn through the API).
    const current = await api<{ floorPlan: { version: number } }>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
    await api(page, token, "POST", `${BASE}/floor-plan-layouts/${plan.id}/draw-stalls`, {
      expectedVersion: current.floorPlan.version,
      stalls: [{ code: "E2E-V9", stallType: "standard", price: 5000, x: 900, y: 900, width: 60, height: 40 }],
    });
    await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText(/The plan has changed since the import/)).toBeVisible();
    expect((await loadStalls(page, token)).filter((s) => (s.code ?? "").startsWith("E2E-V"))).toHaveLength(4);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("the import dialog fits the screen, keeps Create in reach, and works by touch", async ({ page }) => {
      const token = await login(page);
      const plan = await createDraft(page, token);
      await page.goto(`/organizer/exhibitions/${EXHIBITION_ID}/floor-plan`);
      await page.getByRole("button", { name: "Import plan file" }).click();

      // Twelve stalls labelled E2E-M1..12 (E2E- codes are removed at the start of the next run).
      let rects = "";
      for (let i = 0; i < 12; i += 1) {
        const x = 20 + (i % 4) * 120;
        const y = 20 + Math.floor(i / 4) * 90;
        rects += `<rect x="${x}" y="${y}" width="100" height="70" fill="none" stroke="black"/><text x="${x + 40}" y="${y + 40}">E2E-M${i + 1}</text>`;
      }
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 300">${rects}</svg>`;
      await page.locator("#import-file").setInputFiles({ name: "plan.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
      await expect(page.getByLabel("Stall code")).toHaveCount(12);

      // Nothing scrolls sideways, in the dialog or the page.
      const widths = await page.getByRole("dialog").evaluate((dialog) => ({
        dialog: dialog.scrollWidth - dialog.clientWidth,
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
      expect(widths.dialog).toBeLessThanOrEqual(0);
      expect(widths.page).toBeLessThanOrEqual(0);

      // The long stall list does not scroll inside the scrolling sheet (a scroll trap on touch screens).
      const listOverflow = await page.getByLabel("Stall code").first().evaluate((input) => {
        const list = input.closest("div.divide-y") as HTMLElement;
        return getComputedStyle(list).overflowY;
      });
      expect(listOverflow).toBe("visible");

      // Create and Cancel stay on screen without scrolling, side by side.
      const create = page.getByRole("button", { name: "Create 12 stalls" });
      const cancel = page.getByRole("button", { name: "Cancel" });
      // The sheet slides up when it opens; measure once it has stopped moving, not mid-animation.
      // Both buttons are read in one go and compared with each other, so a frame in between cannot skew the result.
      await expect.poll(async () => {
        const [c, k] = await Promise.all([create.boundingBox(), cancel.boundingBox()]);
        return c && k ? c.y + c.height <= 844 && Math.abs(c.y - k.y) < 4 : false;
      }, { message: "Create and Cancel should settle side by side inside the screen" }).toBe(true);
      // The poll above is the position check; reading the two boxes again one after the other could land on a late
      // frame of the sheet's slide and fail on its own, so only the size (which the slide does not change) is read here.
      const box = await create.boundingBox();
      expect(box && box.height).toBeGreaterThanOrEqual(40);

      // Touch: tap a box on the preview to reach that stall, and checkboxes in the list.
      const preview = page.getByRole("img", { name: /Preview of 12 stalls to import/ });
      await preview.scrollIntoViewIfNeeded();
      await preview.locator("rect").first().tap();
      await expect(page.getByLabel("Stall code").first()).toBeFocused();
      await page.getByRole("checkbox", { name: /Import stall E2E-M1$/ }).tap();
      await expect(page.getByText(/11 of 12 stalls selected/)).toBeVisible();
      await page.getByRole("checkbox", { name: /Import stall E2E-M2$/ }).tap();
      await expect(page.getByText(/10 of 12 stalls selected/)).toBeVisible();
      await page.getByRole("button", { name: "Tick all", exact: true }).tap();
      await expect(page.getByText(/12 of 12 stalls selected/)).toBeVisible();

      // Fill the price and create them from the sticky button.
      await page.getByLabel("Price for all (\u20b9)").fill("9000");
      await expect(create).toBeEnabled();
      await create.tap();
      await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
      const detail = await api<{ objects: unknown[] }>(page, token, "GET", `${BASE}/floor-plan-layouts/${plan.id}`);
      expect(detail.objects).toHaveLength(12);
    });
  });
});

test.describe("A hall with exhibitors", () => {
  test.beforeEach(() => boothHall.createBoothHall());
  test.afterAll(() => boothHall.removeBoothHall());

  test("a visitor plans a route on a phone: opens a stall, gets directions, adds stops and ticks them off", async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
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
    const response = await request.post("/api/auth/login", { data: { email: "biz1.owner@eventpass.test", password: PASSWORD } });
    expect(response.ok()).toBeTruthy();
    const exhibitorToken = (await response.json()).token as string;
    await request.dispose();

    const signedIn = async (token: string) => {
      const context = await browser.newContext();
      await context.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
      return context.newPage();
    };
    const [exhibitor, organizer, visitor] = [await signedIn(exhibitorToken), await signedIn(authToken), await browser.newPage()];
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
