import { test, expect, type Page } from "@playwright/test";

const PASSWORD = "DevPassword123!";

async function loginAs(page: Page, email: string) {
  const response = await page.request.post("/api/auth/login", {
    data: { email, password: PASSWORD },
  });
  expect(response.ok(), `login failed for ${email}: ${await response.text()}`).toBeTruthy();
  const payload = await response.json();
  expect(payload.token).toBeTruthy();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
  return payload.token as string;
}

/**
 * Audits the navigation contract for each primary dashboard persona.
 * This checks that visible sidebar destinations render and do not redirect
 * to a 404 or access-denied surface. Feature-specific specs cover mutations.
 */
async function auditVisibleSidebarLinks(page: Page, homePath: string) {
  await page.goto(homePath);
  const nav = page.locator("aside nav");
  await expect(nav).toBeVisible();

  const links = await nav.getByRole("link").evaluateAll((elements) =>
    elements
      .map((element) => ({
        label: element.textContent?.trim().replace(/\s+/g, " ") ?? "",
        href: element.getAttribute("href") ?? "",
      }))
      .filter((item) => item.href.startsWith("/")),
  );

  expect(links.length, `${homePath} should expose dashboard navigation links`).toBeGreaterThan(1);

  const runtimeErrors: string[] = [];
  const onPageError = (error: Error) => runtimeErrors.push(error.message);
  page.on("pageerror", onPageError);

  for (const { label, href } of links) {
    await test.step(`${homePath}: ${label || href} -> ${href}`, async () => {
      await page.goto(href);
      await expect(page.locator("header, aside").first(), `${href} should render the dashboard shell`).toBeVisible({
        timeout: 60_000,
      });
      await expect(page.getByRole("heading", { name: "404", exact: true }), `${href} should not render 404`).toHaveCount(0);
      await expect(page.getByText("Access Denied", { exact: true }), `${href} should not deny the owning persona`).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:\\?.*)?$"));

      // A shell-only assertion can pass while the destination's main content is blank.
      // Require meaningful page content and reject generic route-level error surfaces.
      const main = page.locator("main").first();
      await expect(main, `${href} should render its main content region`).toBeVisible();
      await expect(main, `${href} should not render an empty main content region`).toHaveText(/\S{3,}/);
      await expect(main.getByText(/something went wrong|failed to load this page|page not found/i), `${href} should not render a generic route error`).toHaveCount(0);
    });
  }

  page.off("pageerror", onPageError);
  expect(runtimeErrors, `${homePath} sidebar destinations should not throw uncaught browser errors`).toEqual([]);
}

test.describe("Dashboard sidebar navigation audit", () => {
  test("organizer owner can open every visible sidebar destination", async ({ page }) => {
    await loginAs(page, "org1.owner@eventpass.test");
    await auditVisibleSidebarLinks(page, "/organizer");
  });

  test("stale organizer context requires explicit workspace selection when multiple dashboards are accessible", async ({ page }) => {
    await loginAs(page, "org1.owner@eventpass.test");
    const ownerA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const ownerB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    let dashboardCreateRequests = 0;
    let dashboardDataRequests = 0;

    await page.route("**/api/auth/me", async (route) => {
      const response = await route.fetch();
      const payload = await response.json();
      payload.user.roles.organizer = [
        { organizerId: "stale-organizer-id", name: "Stale organizer context", role: "ORGANIZER_OWNER" },
        { organizerId: ownerB, name: "Beta Organizer", role: "ORGANIZER_OWNER" },
      ];
      await route.fulfill({ response, json: payload });
    });

    await page.route("**/api/dashboards**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (route.request().method() === "POST" && requestUrl.pathname === "/api/dashboards") {
        dashboardCreateRequests += 1;
        await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ dashboard: {} }) });
        return;
      }
      if (route.request().method() !== "GET") return route.continue();
      if (requestUrl.pathname === "/api/dashboards") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ dashboards: [
            { id: "dashboard-alpha", ownerType: "ORGANIZER", ownerId: ownerA, name: "Alpha Workspace", isDefault: true, version: 1, archivedAt: null, widgets: [] },
            { id: "dashboard-beta", ownerType: "ORGANIZER", ownerId: ownerB, name: "Beta Workspace", isDefault: true, version: 1, archivedAt: null, widgets: [] },
          ] }),
        });
        return;
      }
      if (requestUrl.pathname.endsWith("/data")) {
        dashboardDataRequests += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            dashboardId: requestUrl.pathname.split("/")[3],
            version: 1,
            generatedAt: new Date().toISOString(),
            filters: { from: "2026-09-14T00:00:00.000Z", to: "2026-10-13T23:59:59.999Z" },
            widgets: [],
          }),
        });
        return;
      }
      await route.continue();
    });

    // Intercept the nested dashboard-data URL explicitly. The collection route above
    // covers dashboard listing/creation; this exact route keeps the fake dashboard IDs
    // out of the real API and makes the post-selection request deterministic.
    await page.route("**/api/dashboards/*/data**", async (route) => {
      dashboardDataRequests += 1;
      const requestUrl = new URL(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          dashboardId: requestUrl.pathname.split("/")[3],
          version: 1,
          generatedAt: new Date().toISOString(),
          filters: { from: "2026-09-14T00:00:00.000Z", to: "2026-10-13T23:59:59.999Z" },
          widgets: [],
        }),
      });
    });

    await page.goto("/organizer");
    await expect(page.getByRole("heading", { name: "Choose an organizer workspace" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Alpha Workspace" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Beta Organizer" })).toBeVisible();
    expect(dashboardCreateRequests, "an ambiguous owner context must never auto-create a dashboard").toBe(0);
    expect(dashboardDataRequests, "dashboard metrics should not be requested before a workspace is selected").toBe(0);

    await page.getByRole("button", { name: "Beta Organizer" }).click();
    await expect(page.getByRole("heading", { name: "Beta Workspace" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Switch workspace" })).toBeVisible();
    await expect.poll(() => dashboardDataRequests, { message: "dashboard data should load after the workspace is selected" }).toBe(1);
    expect(dashboardCreateRequests, "selecting an existing workspace must not create another dashboard").toBe(0);

    await page.getByRole("button", { name: "Switch workspace" }).click();
    await expect(page.getByRole("heading", { name: "Choose an organizer workspace" })).toBeVisible();
    expect(dashboardCreateRequests).toBe(0);
  });

  test("organizer dashboard quick actions navigate to their real destinations", async ({ page }) => {
    await loginAs(page, "org1.owner@eventpass.test");
    await page.goto("/organizer");
    const quickActions = page.locator('section[aria-labelledby="quick-actions-heading"]');
    await expect(quickActions).toBeVisible();

    const expectedDestinations = [
      { label: "Create event", path: "/organizer/events/new" },
      { label: "Manage exhibitors", path: "/organizer/exhibitors" },
      { label: "Manage tickets", path: "/organizer/tickets" },
      { label: "Check-in scanner", path: "/organizer/checkin" },
      { label: "Payments", path: "/organizer/payments" },
      { label: "Event analytics", path: "/organizer/event-analytics" },
    ];

    for (const destination of expectedDestinations) {
      await test.step(`quick action ${destination.label} opens ${destination.path}`, async () => {
        const action = quickActions.getByRole("link", { name: new RegExp(destination.label) });
        await expect(action).toBeVisible();
        await action.click();
        await expect(page).toHaveURL(new RegExp(destination.path + "$"));
        await expect(page.getByRole("heading", { name: "404", exact: true })).toHaveCount(0);
        await expect(page.getByText("Access Denied", { exact: true })).toHaveCount(0);
        await expect(page.locator("aside nav")).toBeVisible();
        await page.goto("/organizer");
        await expect(quickActions).toBeVisible();
      });
    }
  });

  test("organizer shell scrolls in the main content and Manage plan opens Plan & Billing", async ({ page }) => {
    await loginAs(page, "org1.owner@eventpass.test");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/organizer");
    const main = page.locator("#dashboard-main-content");
    const nav = page.locator("aside nav");
    await expect(main).toBeVisible();
    await expect(nav).toBeVisible();

    const scrollContract = await page.evaluate(() => {
      const mainElement = document.querySelector("#dashboard-main-content");
      const navElement = document.querySelector("aside nav");
      const shell = mainElement?.parentElement?.parentElement;
      if (!(mainElement instanceof HTMLElement) || !(navElement instanceof HTMLElement) || !(shell instanceof HTMLElement)) {
        return null;
      }
      return {
        mainOverflowY: getComputedStyle(mainElement).overflowY,
        sidebarNavOverflowY: getComputedStyle(navElement).overflowY,
        shellOverflow: getComputedStyle(shell).overflow,
      };
    });
    // The page scrolls in main; the sidebar list scrolls on its own so no item is cut off on short screens.
    expect(scrollContract).toEqual({
      mainOverflowY: "auto",
      sidebarNavOverflowY: "auto",
      shellOverflow: "hidden",
    });
    const lastNavItem = nav.getByRole("link", { name: "Settings" });
    await lastNavItem.scrollIntoViewIfNeeded();
    await expect(lastNavItem).toBeInViewport();

    const sidebarPlan = page.locator("aside nav").getByRole("link", { name: "Plan & billing" });
    await expect(sidebarPlan).toBeVisible();
    await sidebarPlan.click();
    await expect(page).toHaveURL(new RegExp("/organizer/plan$"));
    await expect(page.getByRole("heading", { name: "Plan & billing" })).toBeVisible();
    const planContent = page.locator("main div.w-full.max-w-none").first();
    await expect(planContent).toBeVisible();
    await expect.poll(() => planContent.evaluate((element) => getComputedStyle(element).maxWidth)).toBe("none");
    await expect(page.getByRole("link", { name: /View plans and pricing/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Talk to us about Enterprise" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upgrade your plan" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Add-ons", exact: true })).toBeVisible();

    await page.goto("/organizer");
    const managePlan = page.getByRole("link", { name: "Manage plan" });
    await expect(managePlan).toBeVisible();
    await managePlan.click();
    await expect(page).toHaveURL(new RegExp("/organizer/plan$"));
    await expect(page.getByRole("heading", { name: "Plan & billing" })).toBeVisible();
  });

  test("exhibitor owner can open every visible sidebar destination", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");
    await auditVisibleSidebarLinks(page, "/exhibitor-dashboard");
  });

  test("exhibitor dashboard actions open profile, exhibition list, and the correct empty/populated state", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");
    await page.goto("/exhibitor-dashboard");
    await expect(page.getByText(/enable payouts/i)).toHaveCount(0);

    const completeProfile = page.getByRole("link", { name: "Complete", exact: true });
    if (await completeProfile.isVisible().catch(() => false)) {
      await completeProfile.click();
      await expect(page).toHaveURL(/\/exhibitor-dashboard\/business\/profile$/);
      await expect(page.locator("aside nav")).toBeVisible();
      await page.goto("/exhibitor-dashboard");
    }

    const viewAll = page.getByRole("link", { name: /View All/ });
    await expect(viewAll).toBeVisible();
    await viewAll.click();
    // "View all" under confirmed exhibitions opens My bookings (the old Exhibitions page listed the same).
    await expect(page).toHaveURL(/\/exhibitor-dashboard\/participations$/);
    await expect(page.getByRole("heading", { name: "404", exact: true })).toHaveCount(0);
    await expect(page.getByText("Access Denied", { exact: true })).toHaveCount(0);

    await page.goto("/exhibitor-dashboard");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Confirmed exhibitions", exact: true })).toBeVisible();
    const confirmedRows = page.locator('a[href="/exhibitor-dashboard/participations"]');
    const browse = page.getByRole("link", { name: /Browse Exhibitions/ });
    // Wait for the participation query to settle before deciding whether this is the
    // populated or empty state; do not assume networkidle means React Query has rendered.
    await expect.poll(async () => {
      const rows = await confirmedRows.count();
      const browseVisible = await browse.isVisible().catch(() => false);
      return rows > 0 || browseVisible;
    }, { message: "dashboard should render confirmed participations or its empty-state Browse Exhibitions action" }).toBe(true);

    if (await confirmedRows.count()) {
      await confirmedRows.first().click();
      await expect(page).toHaveURL(/\/exhibitor-dashboard\/participations$/);
      await expect(page.getByRole("heading", { name: "404", exact: true })).toHaveCount(0);
    } else {
      await expect(browse).toBeVisible();
      await browse.click();
      await expect(page).toHaveURL(/\/exhibitions$/);
      await expect(page.getByRole("heading", { name: "404", exact: true })).toHaveCount(0);
    }
  });

  test("exhibitor exhibitions list recovers from a failed participation request", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");
    let participationRequests = 0;
    let allowRecovery = false;
    await page.route("**/api/exhibitor/participations**", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      participationRequests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected participation list failure" }),
        });
        return;
      }
      await route.continue();
    });

    // The old Exhibitions page now lands on My bookings, which lists the same participations.
    await page.goto("/exhibitor-dashboard/exhibitions");
    await expect(page).toHaveURL(/\/exhibitor-dashboard\/participations$/);
    await expect(page.getByText("Couldn't load your applications.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Couldn't load your applications.");

    allowRecovery = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "My bookings", exact: true })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect.poll(() => participationRequests, {
      message: "retry should re-request the exhibitor participation list",
    }).toBeGreaterThanOrEqual(2);
  });

  test("company profile validates required fields and Cancel restores unsaved edits", async ({ page }) => {
    const token = await loginAs(page, "biz1.owner@eventpass.test");
    const auth = { Authorization: `Bearer ${token}` };
    const beforeResponse = await page.request.get("/api/business", { headers: auth });
    expect(beforeResponse.status(), await beforeResponse.text()).toBe(200);
    const before = (await beforeResponse.json()).business;
    expect(before).toBeTruthy();

    await page.goto("/exhibitor-dashboard/business/profile");
    await expect(page.getByRole("heading", { name: "Company profile" })).toBeVisible();

    await page.getByRole("combobox", { name: "Business type" }).click();
    await page.getByRole("option", { name: "Proprietorship" }).click();
    await page.getByLabel("Company Name *").fill("   ");
    await page.getByLabel("Business Address *").fill("   ");
    await page.getByRole("button", { name: "Save Changes" }).click();

    await expect(page.getByText(/Please complete the required fields: Company Name, Business Address./)).toBeVisible();
    await expect(page.getByLabel("Company Name *")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Business Address *")).toHaveAttribute("aria-invalid", "true");

    const afterInvalidResponse = await page.request.get("/api/business", { headers: auth });
    expect(afterInvalidResponse.status()).toBe(200);
    expect((await afterInvalidResponse.json()).business.companyName).toBe(before.companyName);

    await page.getByLabel("Company Name *").fill("Unsaved temporary company name");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Company Name *")).toHaveValue(before.companyName ?? "");
    await expect(page.getByLabel("Company Name *")).not.toHaveAttribute("aria-invalid", "true");
  });

  test("company profile save failure is visible and preserves unsaved edits", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");
    await page.goto("/exhibitor-dashboard/business/profile");
    await expect(page.getByRole("heading", { name: "Company profile" })).toBeVisible();

    let injectedFailureCount = 0;
    await page.route("**/*", async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname.replace(/\/$/, "");
      if (request.method() !== "PUT" || !pathname.endsWith("/business")) return route.continue();
      injectedFailureCount += 1;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Injected company profile save failure" }),
      });
    });

    const changedName = `Unsaved company profile ${Date.now()}`;
    await page.getByLabel("Company Name *").fill(changedName);
    await page.getByRole("combobox", { name: "Business type" }).click();
    await page.getByRole("option", { name: "Proprietorship" }).click();
    await page.getByLabel("Business Address *").fill("123 E2E Test Street");
    const saveResponse = page.waitForResponse((response) =>
      response.request().method() === "PUT" &&
      new URL(response.url()).pathname.replace(/\/$/, "").endsWith("/business"),
    );
    await page.getByRole("button", { name: "Save Changes" }).click();
    const failedSave = await saveResponse;
    expect(failedSave.status(), "company profile save should receive the injected HTTP 500").toBe(500);
    expect(injectedFailureCount, "the browser route must intercept the profile update request").toBe(1);

    await expect(page.getByText("Injected company profile save failure")).toBeVisible();
    await expect(page.getByText("Profile updated successfully")).toHaveCount(0);
    await expect(page.getByLabel("Company Name *")).toHaveValue(changedName);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  test("company logo upload rejects unsupported types and files larger than 2MB before sending", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");
    await page.goto("/exhibitor-dashboard/business/profile");
    const fileInput = page.getByTestId("company-logo-input");

    await fileInput.setInputFiles({
      name: "not-an-image.gif",
      mimeType: "image/gif",
      buffer: Buffer.from("GIF89a"),
    });
    await expect(page.getByText("Choose a PNG, JPG, or WebP image.")).toBeVisible();

    await fileInput.setInputFiles({
      name: "oversized.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
    });
    await expect(page.getByText("Logo must be 2MB or smaller.")).toBeVisible();
    await expect(page.getByText("Uploading...")).toHaveCount(0);
  });

  test("multi-business exhibitor must select a valid active business before business data loads", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");

    const businessRequests: string[] = [];
    await page.route("**/api/exhibitor-members", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          memberships: [
            { id: "membership-1", exhibitorBusinessId: "business-1", role: "owner", status: "active", business: { id: "business-1", companyName: "First Business", suspended: false } },
            { id: "membership-2", exhibitorBusinessId: "business-2", role: "admin", status: "active", business: { id: "business-2", companyName: "Second Business", suspended: false } },
            { id: "membership-3", exhibitorBusinessId: "business-suspended", role: "owner", status: "active", business: { id: "business-suspended", companyName: "Suspended Business", suspended: true } },
          ],
        }),
      });
    });
    await page.route("**/api/business", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const selectedBusinessId = route.request().headers()["x-exhibitor-business-id"];
      if (selectedBusinessId) businessRequests.push(selectedBusinessId);
      await route.fulfill({
        status: selectedBusinessId ? 200 : 400,
        contentType: "application/json",
        body: JSON.stringify(selectedBusinessId
          ? { business: { id: selectedBusinessId, companyName: selectedBusinessId === "business-2" ? "Second Business" : "First Business", address: "E2E address", logoUrl: null } }
          : { error: "Select an active exhibitor business" }),
      });
    });

    await page.goto("/exhibitor-dashboard");
    const selector = page.getByRole("combobox", { name: "Select active exhibitor business" });
    await expect(selector).toBeVisible();
    await expect(page.getByText("Choose an active business from the selector above to view its profile completion.")).toBeVisible();
    expect(businessRequests).toEqual([]);

    await selector.click();
    await expect(page.getByRole("option", { name: "Suspended Business" })).toHaveCount(0);
    await page.getByRole("option", { name: "Second Business" }).click();

    await expect(selector).toContainText("Second Business");
    await expect.poll(() => businessRequests).toContain("business-2");
  });

  test("switching businesses discards unsaved profile edits from the previous business", async ({ page }) => {
    const token = await loginAs(page, "biz1.owner@eventpass.test");
    const authResponse = await page.request.get("/api/auth/me", { headers: { Authorization: `Bearer ${token}` } });
    expect(authResponse.status()).toBe(200);
    const authPayload = await authResponse.json();
    // Keep the mocked membership list and the client-side permission context aligned.
    // The profile page correctly denies access when the selected business has no
    // matching role entry, so both test businesses must be represented here.
    authPayload.user.roles.exhibitor = [
      {
        exhibitorBusinessId: "business-1",
        name: "First Business",
        role: "EXHIBITOR_OWNER",
      },
      {
        exhibitorBusinessId: "business-2",
        name: "Second Business",
        role: "EXHIBITOR_ADMIN",
      },
    ];
    await page.route("**/api/auth/me", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(authPayload),
    }));
    await page.route("**/api/exhibitor-members", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        memberships: [
          { id: "membership-1", exhibitorBusinessId: "business-1", role: "owner", status: "active", business: { id: "business-1", companyName: "First Business", suspended: false } },
          { id: "membership-2", exhibitorBusinessId: "business-2", role: "admin", status: "active", business: { id: "business-2", companyName: "Second Business", suspended: false } },
        ],
      }),
    }));
    await page.route("**/api/business", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const id = route.request().headers()["x-exhibitor-business-id"];
      await route.fulfill({
        status: id ? 200 : 400,
        contentType: "application/json",
        body: JSON.stringify(id ? {
          business: {
            id,
            companyName: id === "business-2" ? "Second Business" : "First Business",
            businessType: "proprietorship",
            address: id === "business-2" ? "Second Address" : "First Address",
            gst: null,
            pan: null,
            website: null,
            logoUrl: null,
            kycStatus: "pending",
          },
        } : { error: "Select an active exhibitor business" }),
      });
    });

    await page.goto("/exhibitor-dashboard");
    const selector = page.getByRole("combobox", { name: "Select active exhibitor business" });
    await selector.click();
    await page.getByRole("option", { name: "Second Business" }).click();
    await page.goto("/exhibitor-dashboard/business/profile");
    const companyName = page.getByLabel("Company Name *");
    await expect(companyName).toHaveValue("Second Business");

    await companyName.fill("Unsaved edit from second business");
    await selector.click();
    await page.getByRole("option", { name: "First Business" }).click();

    await expect(companyName).toHaveValue("First Business");
  });

  test("exhibitor document download uses authenticated tenant-scoped API requests", async ({ page }) => {
    const token = await loginAs(page, "biz1.owner@eventpass.test");
    const membershipsResponse = await page.request.get("/api/exhibitor-members", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(membershipsResponse.status(), await membershipsResponse.text()).toBe(200);
    const memberships = (await membershipsResponse.json()).memberships;
    const businessId = memberships.find((membership: { status: string }) => membership.status === "active")?.business?.id
      ?? memberships.find((membership: { status: string }) => membership.status === "active")?.exhibitorBusinessId;
    expect(businessId).toBeTruthy();
    await page.addInitScript((id) => localStorage.setItem("exhibittix_active_exhibitor_business_id", id), businessId);

    await page.route((url) => url.pathname === "/api/documents" || url.pathname.startsWith("/api/documents/"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          documents: [{
            id: "e2e-private-document",
            exhibitorBusinessId: businessId,
            uploadedByUserId: null,
            name: "Exhibitor test certificate.pdf",
            fileUrl: "/api/documents/e2e-private-document/download",
            category: "general",
            reviewStatus: "not_required",
            rejectionReason: null,
            submittedAt: null,
            reviewedAt: null,
            reviewedByUserId: null,
            archivedAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }],
        }),
      });
    });

    let downloadAuthorization: string | undefined;
    let downloadBusinessId: string | undefined;
    await page.route("**/api/documents/e2e-private-document/download**", async (route) => {
      downloadAuthorization = route.request().headers().authorization;
      downloadBusinessId = new URL(route.request().url()).searchParams.get("businessId") ?? undefined;
      await route.fulfill({
        status: 200,
        contentType: "application/pdf",
        body: "%PDF-1.4\n% ExhibitTix E2E private document\n%%EOF",
      });
    });

    await page.goto("/exhibitor-dashboard/documents");
    const downloadButton = page.getByRole("button", { name: "Download Exhibitor test certificate.pdf" });
    await expect(downloadButton).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await downloadButton.click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe("Exhibitor test certificate.pdf");
    expect(downloadAuthorization).toMatch(/^Bearer\s+\S+/);
    expect(downloadBusinessId).toBe(businessId);
  });

  test("exhibitor document preview supports images and clearly rejects unsupported MIME types", async ({ page }) => {
    const token = await loginAs(page, "biz1.owner@eventpass.test");
    const membershipsResponse = await page.request.get("/api/exhibitor-members", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(membershipsResponse.status(), await membershipsResponse.text()).toBe(200);
    const memberships = (await membershipsResponse.json()).memberships;
    const activeMembership = memberships.find((membership: { status: string }) => membership.status === "active");
    const businessId = activeMembership?.business?.id ?? activeMembership?.exhibitorBusinessId;
    expect(businessId).toBeTruthy();
    await page.addInitScript((id) => localStorage.setItem("exhibittix_active_exhibitor_business_id", id), businessId);

    const documents = [
      {
        id: "e2e-image-preview",
        exhibitorBusinessId: businessId,
        uploadedByUserId: null,
        name: "Exhibitor logo.svg",
        fileUrl: "/api/documents/e2e-image-preview/download",
        category: "general",
        reviewStatus: "not_required",
        rejectionReason: null,
        submittedAt: null,
        reviewedAt: null,
        reviewedByUserId: null,
        archivedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "e2e-unsupported-preview",
        exhibitorBusinessId: businessId,
        uploadedByUserId: null,
        name: "Exhibitor notes.txt",
        fileUrl: "/api/documents/e2e-unsupported-preview/download",
        category: "general",
        reviewStatus: "not_required",
        rejectionReason: null,
        submittedAt: null,
        reviewedAt: null,
        reviewedByUserId: null,
        archivedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    await page.route((url) => url.pathname === "/api/documents" || url.pathname.startsWith("/api/documents/"), async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/download")) {
        const isImage = url.pathname.includes("e2e-image-preview");
        await route.fulfill({
          status: 200,
          contentType: isImage ? "image/svg+xml" : "text/plain",
          body: isImage ? '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#2563eb"/></svg>' : "plain text fixture",
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ documents }) });
    });

    await page.goto("/exhibitor-dashboard/documents");
    await page.getByRole("button", { name: "Preview Exhibitor logo.svg" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("img", { name: "Exhibitor logo.svg" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();

    await page.getByRole("button", { name: "Preview Exhibitor notes.txt" }).click();
    await expect(page.getByText("Preview is available only for PDF and image documents. Download the file to open it.")).toBeVisible();
    await expect(page.getByTitle("Exhibitor notes.txt")).toHaveCount(0);
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("button", { name: "Download Exhibitor notes.txt" })).toBeVisible();
  });

  test("exhibitor business pages do not promise unavailable payouts", async ({ page }) => {
    await loginAs(page, "biz1.owner@eventpass.test");

    await page.goto("/exhibitor-dashboard");
    await expect(page.getByText(/enable payouts/i)).toHaveCount(0);
    await expect(page.getByText(/payout processing is not available yet/i)).toHaveCount(0);

    await page.goto("/exhibitor-dashboard/business/profile");
    await expect(page.getByRole("heading", { name: "Company profile" })).toBeVisible();
    await expect(page.getByText(/enable all features including payouts/i)).toHaveCount(0);
    await expect(page.getByText(/payouts will be processed/i)).toHaveCount(0);
    await expect(page.getByText(/details will be reviewed before payouts begin/i)).toHaveCount(0);
  });

  test("platform admin can open every visible sidebar destination", async ({ page }) => {
    await loginAs(page, "platform.admin@eventpass.test");
    await auditVisibleSidebarLinks(page, "/platform");
  });
});


test("primary dashboards do not overflow at mobile and tablet widths", async ({ page }) => {
  const assertNoHorizontalOverflow = async (route: string, width: number) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 1024 });
    await page.goto(route);
    await expect(page.locator("header:visible, main:visible, aside:visible").first(), `${route} should render at ${width}px`).toBeVisible({ timeout: 60_000 });
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(dimensions.content, `${route} has horizontal overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport);

    await page.keyboard.press("Tab");
    const focusState = await page.evaluate(() => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || active === document.body) return null;
      const rect = active.getBoundingClientRect();
      const style = window.getComputedStyle(active);
      return {
        interactive: active.matches('a,button,input,select,textarea,[tabindex]:not([tabindex="-1"])'),
        visible: rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden",
        focusIndicator: (style.outlineStyle !== "none" && style.outlineWidth !== "0px") || style.boxShadow !== "none",
      };
    });
    expect(focusState?.interactive, `${route} should expose a keyboard-reachable control at ${width}px`).toBe(true);
    expect(focusState?.visible, `${route} keyboard focus should remain visible at ${width}px`).toBe(true);
    expect(focusState?.focusIndicator, `${route} keyboard focus should have a visible indicator at ${width}px`).toBe(true);
  };

  const personas = [
    { email: "org1.owner@eventpass.test", route: "/organizer" },
    { email: "biz1.owner@eventpass.test", route: "/exhibitor-dashboard" },
    { email: "platform.admin@eventpass.test", route: "/platform" },
  ];

  for (const persona of personas) {
    await loginAs(page, persona.email);
    await assertNoHorizontalOverflow(persona.route, 375);
    await assertNoHorizontalOverflow(persona.route, 768);
  }

  const visitorEmail = `e2e-responsive-visitor-${Date.now()}@example.com`;
  const signup = await page.request.post("/api/auth/signup", {
    data: { acceptedTerms: true,
      email: visitorEmail,
      password: PASSWORD,
      fullName: "E2E Responsive Visitor",
      userType: "visitor",
    },
  });
  expect(signup.status(), `visitor signup failed: ${await signup.text()}`).toBe(201);
  const visitor = await signup.json();
  expect(visitor.token).toBeTruthy();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), visitor.token);
  await assertNoHorizontalOverflow("/my-tickets", 375);
  await assertNoHorizontalOverflow("/my-tickets", 768);
});


test.describe("Authenticated dashboard mobile smoke", () => {
  test("organizer, exhibitor, visitor and platform admin render without horizontal overflow on phone widths", async ({ page, request }) => {
    const personas: Array<{ name: string; homePath: string; email?: string }> = [
      { name: "organizer", homePath: "/organizer", email: "org1.owner@eventpass.test" },
      { name: "exhibitor", homePath: "/exhibitor-dashboard", email: "biz1.owner@eventpass.test" },
      { name: "platform admin", homePath: "/platform", email: "platform.admin@eventpass.test" },
    ];

    for (const persona of personas) {
      await test.step(`${persona.name} dashboard at phone width`, async () => {
        const token = await loginAs(page, persona.email!);
        await page.setViewportSize({ width: 390, height: 844 });
        const runtimeErrors: string[] = [];
        const onPageError = (error: Error) => runtimeErrors.push(error.message);
        page.on("pageerror", onPageError);

        await page.goto(persona.homePath);
        await expect(page.locator("main").first(), `${persona.name} should render main content`).toBeVisible();
        await expect(page.locator("main").first()).toHaveText(/\S{3,}/);
        const dimensions = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
        }));
        expect(
          dimensions.document,
          `${persona.name} horizontal overflow: document ${dimensions.document}px > viewport ${dimensions.viewport}px`,
        ).toBeLessThanOrEqual(dimensions.viewport + 1);
        expect(runtimeErrors, `${persona.name} dashboard should not throw uncaught browser errors`).toEqual([]);
        page.off("pageerror", onPageError);
      });
    }

    await test.step("visitor dashboard at phone width", async () => {
      const email = `e2e-mobile-visitor-${Date.now()}@example.com`;
      const signup = await request.post("/api/auth/signup", {
        data: { acceptedTerms: true, email, password: PASSWORD, fullName: "E2E Mobile Visitor", userType: "visitor" },
      });
      expect(signup.status(), `visitor signup failed: ${await signup.text()}`).toBe(201);
      const payload = await signup.json();
      await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
      await page.setViewportSize({ width: 390, height: 844 });
      const runtimeErrors: string[] = [];
      const onPageError = (error: Error) => runtimeErrors.push(error.message);
      page.on("pageerror", onPageError);
      await page.goto("/my-tickets");
      // The visitor ticket screen uses a page container rather than a semantic <main>.
      // Assert its actual visible page content without imposing an unrelated landmark contract.
      await expect(page.locator("body")).toBeVisible();
      await expect(page.locator("body")).toHaveText(/\S{3,}/);
      await expect(page).toHaveURL(/\/my-tickets(?:[?#].*)?$/);
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
      }));
      expect(dimensions.document, `visitor horizontal overflow: document ${dimensions.document}px > viewport ${dimensions.viewport}px`)
        .toBeLessThanOrEqual(dimensions.viewport + 1);
      expect(runtimeErrors, "visitor dashboard should not throw uncaught browser errors").toEqual([]);
      page.off("pageerror", onPageError);
    });
  });
});
