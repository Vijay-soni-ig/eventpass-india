import { test, expect, type Page } from "@playwright/test";
import { pickPlace } from "./helpers/location";

const EVENT_ID = "e2e-public-event-001";
const EVENT_TITLE = "E2E Public Conference 2026";
const EMAIL = "org1.owner@eventpass.test";
const PASSWORD = "DevPassword123!";

async function login(page: Page, email = EMAIL): Promise<string> {
  const response = await page.request.post("/api/auth/login", {
    data: { email, password: PASSWORD },
  });
  expect(response.ok()).toBeTruthy();
  const payload = await response.json();
  expect(payload.token).toBeTruthy();
  await page.addInitScript((token) => localStorage.setItem("eventpass_token", token), payload.token);
  return payload.token;
}

test.describe("Organizer Universal Event flows", () => {
  test("redirects the legacy organizer analytics route to universal event analytics", async ({ page }) => {
    await login(page);
    await page.goto("/organizer/analytics");
    await expect(page).toHaveURL(/\/organizer\/event-analytics$/);
    // The analytics page can legitimately render either its populated heading or its empty state\n    // when the test database has no organizer events. The redirect contract is the URL; verify\n    // that the canonical analytics surface rendered without coupling the test to seeded data.\n    await expect(page.getByText(/Event Analytics|No events yet/).first()).toBeVisible();
  });


  test("organizer event analytics API failures recover when retry is clicked", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route("**/api/organizer/event-analytics/**", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected event analytics failure" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          event: { id: EVENT_ID, title: EVENT_TITLE, status: "PUBLISHED", startDate: null, endDate: null, timezone: "Asia/Kolkata" },
          registrations: { total: 0, confirmed: 0, pending: 0, cancelled: 0 },
          tickets: { total: 0, active: 0, used: 0, cancelled: 0, refunded: 0, checkInRate: 0 },
          checkIns: { total: 0 },
          orders: { paid: 0, refunded: 0, grossPaid: 0, refundedAmount: 0, netTicketRevenue: 0 },
          ticketTypes: [],
        }),
      });
    });

    await page.goto("/organizer/event-analytics");
    await expect(page.getByRole("heading", { name: "Couldn't load event analytics" })).toBeVisible({ timeout: 15_000 });
    const failedRequests = requests;
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    allowRecovery = true;
    await retry.click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("heading", { name: "Couldn't load event analytics" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Event analytics", exact: true })).toBeVisible();
  });

  test("keeps a non-Exhibition event on the universal list, overview and editor routes", async ({ page }) => {
    const token = await login(page);

    await page.goto("/organizer/events");
    await page.waitForLoadState("networkidle");
    const eventsResponse = await page.request.get("/api/events?search=" + encodeURIComponent(EVENT_TITLE), {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(eventsResponse.ok()).toBeTruthy();
    const eventsPayload = await eventsResponse.json();
    expect(eventsPayload.events.some((event: { id: string; title: string }) => event.id === EVENT_ID && event.title === EVENT_TITLE)).toBeTruthy();
    // The list is paginated (20, newest first) and earlier specs create many events, so
    // narrow it with the page's own search box instead of relying on page 1 contents.
    await page.getByPlaceholder("Search events...").fill(EVENT_TITLE);
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    const eventCard = page.locator("div.rounded-xl.border").filter({ hasText: EVENT_TITLE }).first();
    await expect(eventCard).toBeVisible();
    await expect(eventCard.getByRole("link", { name: "Open Exhibition" })).toHaveCount(0);
    await expect(eventCard.getByRole("link", { name: "Open" })).toBeVisible();
    // The list settles on the one result first; a menu opened before that closes again with the old list.
    await expect(page.getByText("of 1 events")).toBeVisible();
    await eventCard.getByRole("button", { name: `More actions for ${EVENT_TITLE}` }).click();
    await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
    await page.keyboard.press("Escape");

    await eventCard.getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp("/organizer/events/" + EVENT_ID + "$"));
    // One event hub (UX review P1 #7): live numbers, and no internal "Universal Event workspace" wording.
    await expect(page.getByRole("region", { name: "Event numbers" })).toBeVisible();
    await expect(page.getByTestId("event-kpi-tickets")).toContainText("Tickets sold");
    await expect(page.getByText("Universal Event workspace")).toHaveCount(0);
    await expect(page.getByText("Conference", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open exhibition workspace" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Manage participants" })).toHaveCount(0);
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Preview registration" })).toBeVisible();
    // The seeded event has the TICKETING module enabled, so the link is expected -- and it must
    // stay on the universal event route rather than an Exhibition one.
    await expect(page.getByRole("menuitem", { name: "Preview ticketing" })).toHaveAttribute("href", "/event/" + EVENT_ID + "/tickets");
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/\/organizer\/exhibitions\//);

    await page.getByRole("link", { name: "Edit event" }).click();
    await expect(page).toHaveURL(new RegExp("/organizer/events/" + EVENT_ID + "/edit$"));
    await expect(page.getByRole("navigation", { name: "breadcrumb" }).locator('[aria-current="page"]').filter({ hasText: /Edit event|Features & settings/ })).toBeVisible();
    await expect(page.getByText("Event ID " + EVENT_ID)).toBeVisible();
    await expect(page.getByText("Event features")).toBeVisible();
    await expect(page.getByRole("link", { name: "Manage Participants" })).toHaveCount(0);
    // The legacy Exhibition editor can expose this phrase in non-visible UI state; the
    // meaningful regression checks are the absence of its legacy workspace link and route.
    await expect(page.getByRole("link", { name: "Open Exhibition" })).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/organizer\/exhibitions\//);
  });
  test("lists linked Exhibitions in All events, leading to their event, and in Exhibition management", async ({ page }) => {
    const token = await login(page);
    const title = "E2E Linked Exhibition Event 2026";

    await page.goto("/organizer/events");
    await page.getByPlaceholder("Search events...").fill(title);
    await expect(page.getByText("of 1 events")).toBeVisible();
    await expect(page.getByRole("link", { name: title, exact: true })).toHaveAttribute("href", "/organizer/events/e2e-linked-event-001");
    await page.getByRole("button", { name: `More actions for ${title}` }).click();
    await expect(page.getByRole("menuitem", { name: "Edit", exact: true })).toHaveAttribute("href", "/organizer/exhibitions/e2e-linked-exhibition-001/details");
    // An exhibition is copied from Exhibitions, where its halls and stalls come with it.
    await expect(page.getByRole("menuitem", { name: "Copy" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The API still leaves exhibitions out when asked to.
    const eventsResponse = await page.request.get("/api/events?search=" + encodeURIComponent(title) + "&excludeExhibitions=true", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(eventsResponse.ok()).toBeTruthy();
    const eventsPayload = await eventsResponse.json();
    expect(eventsPayload.events.some((event: { id: string }) => event.id === "e2e-linked-event-001")).toBeFalsy();

    const exhibitionsResponse = await page.request.get("/api/exhibitions", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(exhibitionsResponse.ok()).toBeTruthy();
    const exhibitionsPayload = await exhibitionsResponse.json();
    expect(exhibitionsPayload.exhibitions.some((exhibition: { id: string }) => exhibition.id === "e2e-linked-exhibition-001")).toBeTruthy();

    await page.goto("/organizer/exhibitions");
    await expect(page.getByRole("heading", { name: "Exhibitions" })).toBeVisible();
    // The list shows the linked exhibition with its sales, and filters by status.
    await expect(page.getByRole("article").first()).toBeVisible();
    await expect(page.getByRole("article").first().getByText("Tickets sold")).toBeVisible();
    await page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name: /Archived/ }).click();
    await expect(page).toHaveURL(/view=archived/);
  });

  test("an exhibition event has one hub: exhibition sections are tabs of the event, and lead back to it", async ({ page }) => {
    await login(page);
    const LINKED_EVENT = "e2e-linked-event-001";
    const LINKED_EXHIBITION = "e2e-linked-exhibition-001";

    // The exhibition screens link back to the event's overview instead of a separate list.
    // An exhibition that has an event has one overview, the event's: the old address lands there.
    await page.goto(`/organizer/exhibitions/${LINKED_EXHIBITION}/details`);
    await expect(page.getByRole("link", { name: "Back to event overview" })).toHaveAttribute("href", `/organizer/events/${LINKED_EVENT}`);
    await page.goto(`/organizer/exhibitions/${LINKED_EXHIBITION}/overview`);
    await expect(page).toHaveURL(new RegExp(`/organizer/events/${LINKED_EVENT}$`));

    // With the Exhibition module on, its sections are tabs on the event hub. The seed leaves module
    // rows unset for this event, so the module list is answered here; the server still enforces it.
    await page.route(`**/api/events/${LINKED_EVENT}/modules`, (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ modules: [{ id: "m-exh", eventId: LINKED_EVENT, moduleType: "EXHIBITION", enabled: true }] }),
    }));
    await page.goto(`/organizer/events/${LINKED_EVENT}`);
    const sections = page.getByRole("navigation", { name: "Event workspace sections" });
    await expect(sections.getByRole("link", { name: "Exhibitors" })).toHaveAttribute("href", `/organizer/exhibitions/${LINKED_EXHIBITION}/applications`);
    await expect(sections.getByRole("link", { name: "Stalls" })).toHaveAttribute("href", `/organizer/exhibitions/${LINKED_EXHIBITION}/floor-plan`);
    await expect(sections.getByRole("link", { name: "Event page" })).toHaveAttribute("href", `/organizer/exhibitions/${LINKED_EXHIBITION}/details`);
    await expect(sections.getByRole("link", { name: "Exhibition tools" })).toHaveCount(0);
    await expect(page.getByTestId("event-kpi-stalls")).toContainText("Stalls booked");
    await expect(page.getByText("Universal Event workspace")).toHaveCount(0);
  });

  test("an exhibition's Exhibitors tab lists exhibitors, and its status is changed only through the exhibition", async ({ page }) => {
    await login(page);
    const LINKED_EVENT = "e2e-linked-event-001";
    const LINKED_EXHIBITION = "e2e-linked-exhibition-001";

    await page.goto(`/organizer/exhibitions/${LINKED_EXHIBITION}/exhibitors`);
    await expect(page.getByRole("heading", { name: "Exhibitors", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Event Participants" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Exhibitors views" }).getByRole("link", { name: "Applications" })).toBeVisible();
    await page.goto(`/organizer/exhibitions/${LINKED_EXHIBITION}/stalls`);
    await expect(page.getByRole("heading", { name: "Stall list" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Manage add-ons" })).toBeVisible();

    // Details has no status dropdown: a status change always asks first, on the overview.
    await page.goto(`/organizer/exhibitions/${LINKED_EXHIBITION}/details`);
    await expect(page.getByLabel("Exhibition name")).toBeVisible();
    await expect(page.getByLabel("Status", { exact: true })).toHaveCount(0);

    // The event route refuses a status change for an exhibition event, so pausing must go to the exhibition.
    // The request is answered here, so the shared seed event is left as it was.
    let sent: unknown = null;
    await page.route(`**/api/exhibitions/${LINKED_EXHIBITION}`, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      sent = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ exhibition: { id: LINKED_EXHIBITION } }) });
    });
    await page.goto(`/organizer/events/${LINKED_EVENT}`);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Pause event" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: /Pause/ }).click();
    await expect.poll(() => sent).toEqual({ status: "paused" });
  });

  test("hides event edit and lifecycle actions from read-only organizer roles", async ({ page }) => {
    await login(page, "org1.scanner@eventpass.test");
    await page.goto(`/organizer/events/${EVENT_ID}`);

    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit event" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Archive" })).toHaveCount(0);
  });

  test("cancel event opens a design-system dialog that states the consequences and needs the event name", async ({ page }) => {
    await login(page);
    await page.goto(`/organizer/events/${EVENT_ID}`);
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    // Lifecycle changes live in one menu instead of a row of buttons with a filled red Cancel.
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Cancel event and refund…" }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: `Cancel “${EVENT_TITLE}”?` })).toBeVisible();
    // The copy must match what the server does: it refunds paid orders and messages attendees itself.
    await expect(dialog).toContainText(/refund/);
    await expect(dialog).not.toContainText("not messaged automatically");
    await expect(dialog).toContainText("can't be published again");

    const confirmButton = dialog.getByRole("button", { name: "Cancel event and refund" });
    await expect(confirmButton).toBeDisabled();
    await dialog.getByLabel(/Type .* to confirm/).fill("wrong name");
    await expect(confirmButton).toBeDisabled();
    await dialog.getByLabel(/Type .* to confirm/).fill(EVENT_TITLE);
    await expect(confirmButton).toBeEnabled();

    // Back out: the shared seed event must stay published for other specs.
    await dialog.getByRole("button", { name: "Keep event" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();
  });

  test("archive asks in a design-system dialog and backing out changes nothing", async ({ page }) => {
    await login(page);
    await page.goto(`/organizer/events/${EVENT_ID}`);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: "Archive this event?" })).toBeVisible();
    await expect(dialog).toContainText("you can restore it later");
    await dialog.getByRole("button", { name: "Keep as is" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Archived", { exact: true })).toHaveCount(0);
  });

  test("read-only organizer role cannot mutate a Universal Event through the API", async ({ page }) => {
    const readOnlyToken = await login(page, "org1.scanner@eventpass.test");
    const attemptedTitle = `Unauthorized Event Mutation ${Date.now()}`;

    // Hiding edit controls is not an authorization boundary. Exercise the API directly
    // with a valid read-only organizer session and require the server to deny the write.
    const denied = await page.request.patch(`/api/events/${EVENT_ID}`, {
      headers: { Authorization: `Bearer ${readOnlyToken}` },
      data: { title: attemptedTitle },
    });
    expect(denied.status(), `read-only role must not update an event: ${await denied.text()}`).toBe(404);
    expect((await denied.json()).error).toBe("Event not found");

    // Confirm the denied request did not mutate persisted data by reading as the owner.
    const ownerToken = await login(page, EMAIL);
    const persistedResponse = await page.request.get(`/api/events/${EVENT_ID}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(persistedResponse.status(), await persistedResponse.text()).toBe(200);
    const persisted = (await persistedResponse.json()).event as { title: string };
    expect(persisted.title).toBe(EVENT_TITLE);
    expect(persisted.title).not.toBe(attemptedTitle);
  });

  test("enforces the standalone Universal Event module boundary", async ({ page }) => {
    // Use the seeded admin membership so this three-write boundary test has an independent rate-limit bucket.
    const token = await login(page, "org1.admin@eventpass.test");

    await page.goto(`/organizer/events/${EVENT_ID}/edit`);
    await expect(page.getByText("Event features")).toBeVisible();

    // Event-native exhibitor participation and lead capture are supported;
    // stall booking remains Exhibition-bound until standalone inventory exists.
    await page.getByRole("combobox", { name: "Add a feature" }).click();
    const stallOption = page.getByRole("option", { name: /Stall booking/ });
    await expect(stallOption).toBeVisible();
    await expect(stallOption).toHaveAttribute("aria-disabled", "true");
    const leadsOption = page.getByRole("option", { name: /Leads/ });
    await expect(leadsOption).toBeVisible();
    await expect(leadsOption).not.toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");

    const exhibitorsResponse = await page.request.put(`/api/events/${EVENT_ID}/modules/EXHIBITORS`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { enabled: true },
    });
    expect(exhibitorsResponse.status(), await exhibitorsResponse.text()).toBe(200);
    expect((await exhibitorsResponse.json()).module.enabled).toBe(true);

    const leadsResponse = await page.request.put(`/api/events/${EVENT_ID}/modules/LEADS`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { enabled: true },
    });
    expect(leadsResponse.status(), await leadsResponse.text()).toBe(200);
    expect((await leadsResponse.json()).module.enabled).toBe(true);

    const stallBookingResponse = await page.request.put(`/api/events/${EVENT_ID}/modules/STALL_BOOKING`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { enabled: true },
    });
    expect(stallBookingResponse.status()).toBe(400);
    const payload = await stallBookingResponse.json();
    expect(payload.error).toContain("not yet supported for standalone Universal Events");

    // Restore the deterministic seed state for other specs sharing this Event.
    for (const moduleType of ["LEADS", "EXHIBITORS"]) {
      const reset = await page.request.put(`/api/events/${EVENT_ID}/modules/${moduleType}`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { enabled: false },
      });
      expect(reset.status(), await reset.text()).toBe(200);
    }
  });
  test("API rejects a nonexistent event category without persisting the event", async ({ page }) => {
    const token = await login(page, "org1.admin@eventpass.test");
    const title = `E2E Invalid Category ${Date.now()}`;
    const headers = { Authorization: `Bearer ${token}` };

    const response = await page.request.post("/api/events", {
      headers,
      data: {
        eventType: "CONFERENCE",
        title,
        categoryId: "00000000-0000-4000-8000-000000000000",
        city: "Ahmedabad",
        venue: "E2E Convention Centre",
        startDate: "2027-02-10",
        endDate: "2027-02-11",
        visibility: "public",
        status: "DRAFT",
      },
    });

    expect(response.status(), await response.text()).toBe(400);
    const payload = await response.json();
    expect(payload.error).toContain("categoryId must reference an active Event Category");

    const listResponse = await page.request.get(`/api/events?search=${encodeURIComponent(title)}`, { headers });
    expect(listResponse.ok(), await listResponse.text()).toBeTruthy();
    const listPayload = await listResponse.json();
    expect(
      listPayload.events.some((event: { title: string }) => event.title === title),
      "a rejected category must not leave a partially created event",
    ).toBeFalsy();
  });

  test("saves a draft without a category and leaves category to be completed before publishing", async ({ page }) => {
    await login(page, "org1.admin@eventpass.test");
    await page.goto("/organizer/events/new");
    await page.getByRole("button").filter({ hasText: "Conference" }).first().click();
    await page.getByRole("textbox", { name: "Event title *" }).fill(`E2E Draft Without Category ${Date.now()}`);
    await pickPlace(page, { state: "Gujarat", city: "Ahmedabad" });
    await page.getByRole("textbox", { name: "Venue" }).fill("E2E Convention Centre");
    await page.getByLabel("Start date").fill("2027-02-10");
    await page.getByLabel("End date").fill("2027-02-11");

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved. You can finish it any time from My Events.")).toBeVisible();
    await expect(page).toHaveURL(/\/organizer\/events\/[0-9a-f-]{36}$/);
  });

  test("a title-only draft shows the publish checklist, and each missing item opens its field", async ({ page }) => {
    await login(page, "org1.admin@eventpass.test");
    await page.goto("/organizer/events/new");
    await page.getByRole("button").filter({ hasText: "Conference" }).first().click();
    await page.getByRole("textbox", { name: "Event title *" }).fill(`E2E Checklist Draft ${Date.now()}`);
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page).toHaveURL(/\/organizer\/events\/[0-9a-f-]{36}$/);

    const checklist = page.getByRole("region", { name: "Get your event ready to publish" });
    await expect(checklist).toBeVisible();
    await expect(checklist).toContainText("1 of 8 ready");
    await expect(checklist).toContainText("Add the 3 required items to publish.");
    await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeDisabled();

    await checklist.getByRole("link", { name: /Start and end dates/ }).click();
    await expect(page).toHaveURL(/\/edit#field-dates$/);
    await expect(page.getByLabel("Start date *")).toBeFocused();
  });

  test("rejects missing required event details without creating an event", async ({ page }) => {
    await login(page, "org1.admin@eventpass.test");
    await page.goto("/organizer/events/new");
    await page.getByRole("button").filter({ hasText: "Conference" }).first().click();
    await expect(page.getByRole("heading", { name: "Create Event" })).toBeVisible();

    let createRequests = 0;
    await page.route("**/api/events", async (route) => {
      if (route.request().method() === "POST") createRequests += 1;
      await route.continue();
    });

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Give your event a title to save a draft")).toBeVisible();
    expect(createRequests, "invalid required fields must not send a create request").toBe(0);
    await expect(page).toHaveURL(/\/organizer\/events\/new$/);
  });

  test("rejects an end date earlier than the start date without creating an event", async ({ page }) => {
    await login(page, "org1.admin@eventpass.test");
    await page.goto("/organizer/events/new");
    await page.getByRole("button").filter({ hasText: "Conference" }).first().click();
    await page.getByRole("textbox", { name: "Event title *" }).fill("E2E Invalid Date Range");
    const categoryTrigger = page.getByRole("combobox").first();
    await categoryTrigger.click();
    const categoryOption = page.getByRole("option", { name: "E2E Conferences", exact: true });
    await expect(categoryOption).toBeVisible({ timeout: 15_000 });
    await categoryOption.click();
    await pickPlace(page, { state: "Gujarat", city: "Ahmedabad" });
    await page.getByRole("textbox", { name: "Venue" }).fill("E2E Convention Centre");
    await page.getByLabel("Start date").fill("2027-01-16");
    await page.getByLabel("End date").fill("2027-01-15");

    let createRequests = 0;
    await page.route("**/api/events", async (route) => {
      if (route.request().method() === "POST") createRequests += 1;
      await route.continue();
    });

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("End date cannot be before start date")).toBeVisible();
    expect(createRequests, "invalid date ranges must not send a create request").toBe(0);
    await expect(page).toHaveURL(/\/organizer\/events\/new$/);
  });

  test("creates and publishes a Universal Event without coordinate fields", async ({ page }) => {
    // Use the seeded organizer admin so this mutation-flow test has an independent
    // per-user rate-limit bucket from the owner used by the other organizer suites.
    await login(page, "org1.admin@eventpass.test");
    const title = `E2E Organizer Created Event ${Date.now()}`;

    await page.goto("/organizer/events/new");
    await expect(page.getByRole("heading", { name: "Create Event" })).toBeVisible();

    await page.locator("button").filter({ hasText: "Conference" }).first().click();
    await page.getByRole("textbox", { name: "Event title *" }).fill(title);
    await page.getByRole("textbox", { name: "Description" }).fill("Created by the organizer Universal Event E2E flow.");

    const categoryTrigger = page.getByRole("combobox").first();
    await categoryTrigger.click();
    // The E2E seed guarantees this active category exists. Select it explicitly instead
    // of choosing the first option, which can race async loading or accidentally choose
    // "No category" while the form correctly requires a category.
    const categoryOption = page.getByRole("option", { name: "E2E Conferences", exact: true });
    await expect(categoryOption).toBeVisible({ timeout: 15_000 });
    await categoryOption.click();
    await expect(categoryTrigger).toContainText("E2E Conferences");

    await pickPlace(page, { state: "Gujarat", city: "Ahmedabad" });
    await page.getByRole("textbox", { name: "Venue" }).fill("E2E Convention Centre");
    await page.getByLabel("Start date").fill("2027-01-15");
    await page.getByLabel("End date").fill("2027-01-16");

    // Observe the actual create request before asserting navigation. A URL-only timeout
    // hides whether the form blocked submission or the API rejected the mutation.
    const createResponsePromise = page.waitForResponse(
      (response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/events",
      { timeout: 8_000 },
    ).catch(() => null);
    await page.getByRole("button", { name: "Save draft" }).click();

    const createResponse = await createResponsePromise;
    if (!createResponse) {
      const validationToast = page.getByText(/Give your event a title to save a draft|End date cannot be before start date/);
      await expect(validationToast, "Form blocked submission; expected a validation message").toBeVisible({ timeout: 2_000 });
      throw new Error("Create Event form did not send POST /api/events; client-side validation blocked submission.");
    }
    const createResponseBody = await createResponse.text();
    expect(
      createResponse.ok(),
      `POST /api/events returned HTTP ${createResponse.status()}: ${createResponseBody}`,
    ).toBeTruthy();

    // Do not match the /new route while the create mutation is navigating.
    await expect(page).toHaveURL((url) => url.pathname.startsWith("/organizer/events/") && url.pathname !== "/organizer/events/new", { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByRole("region", { name: "Event numbers" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText("Published", { exact: true })).toBeVisible();

    // Going live offers the share links straight away, WhatsApp included.
    const shareDialog = page.getByRole("dialog", { name: "Your event is live" });
    await expect(shareDialog).toBeVisible();
    await expect(shareDialog.getByRole("link", { name: "Share visitor link on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=/);
    await page.keyboard.press("Escape");
    await expect(shareDialog).toHaveCount(0);

    await page.getByRole("link", { name: "Edit event" }).click();
    await expect(page.getByRole("navigation", { name: "breadcrumb" }).locator('[aria-current="page"]').filter({ hasText: /Edit event|Features & settings/ })).toBeVisible();
    await expect(page.getByLabel("Venue Latitude (Optional)")).toHaveCount(0);
    await expect(page.getByLabel("Venue Longitude (Optional)")).toHaveCount(0);
  });


  test("create-event API failure is visible and preserves entered values for retry", async ({ page }) => {
    await login(page, "org1.admin@eventpass.test");
    const title = `E2E Create Failure ${Date.now()}`;
    let createRequests = 0;

    await page.route("**/api/events", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      createRequests += 1;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Injected event creation failure" }),
      });
    });

    await page.goto("/organizer/events/new");
    await page.getByRole("button").filter({ hasText: "Conference" }).first().click();
    await page.getByRole("textbox", { name: "Event title *" }).fill(title);
    await page.getByRole("textbox", { name: "Description" }).fill("Keep this description after a failed save.");
    const categoryTrigger = page.getByRole("combobox").first();
    await categoryTrigger.click();
    const categoryOption = page.getByRole("option", { name: "E2E Conferences", exact: true });
    await expect(categoryOption).toBeVisible({ timeout: 15_000 });
    await categoryOption.click();
    await pickPlace(page, { state: "Gujarat", city: "Ahmedabad" });
    await page.getByRole("textbox", { name: "Venue" }).fill("E2E Convention Centre");
    await page.getByLabel("Start date").fill("2027-03-10");
    await page.getByLabel("End date").fill("2027-03-11");

    await page.getByRole("button", { name: "Save draft" }).click();

    await expect(page.getByText("Injected event creation failure", { exact: true })).toBeVisible();
    await expect(page.getByText("Event created as a draft", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Create Event" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Event title *" })).toHaveValue(title);
    await expect(page.getByRole("textbox", { name: "Description" })).toHaveValue("Keep this description after a failed save.");
    await expect(categoryTrigger).toContainText("E2E Conferences");
    await expect(page.getByRole("combobox", { name: "City", exact: true })).toContainText("Ahmedabad");
    await expect(page.getByRole("textbox", { name: "Venue" })).toHaveValue("E2E Convention Centre");
    await expect(page.getByLabel("Start date")).toHaveValue("2027-03-10");
    await expect(page.getByLabel("End date")).toHaveValue("2027-03-11");
    await expect(page.getByRole("button", { name: "Save draft" })).toBeEnabled();
    expect(createRequests, "the form should send one failed create request and remain available for retry").toBe(1);
  });


  test("read-only organizer cannot bypass hidden event actions through the mutation API", async ({ page }) => {
    const readOnlyToken = await login(page, "org1.scanner@eventpass.test");
    const ownerToken = await login(page, EMAIL);
    const originalResponse = await page.request.get(`/api/events/${EVENT_ID}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(originalResponse.status(), await originalResponse.text()).toBe(200);
    const originalTitle = (await originalResponse.json()).event.title;

    const unauthorizedUpdate = await page.request.patch(`/api/events/${EVENT_ID}`, {
      headers: { Authorization: `Bearer ${readOnlyToken}` },
      data: { title: "Unauthorized mutation must not persist" },
    });
    expect(unauthorizedUpdate.status(), await unauthorizedUpdate.text()).toBe(404);

    const afterResponse = await page.request.get(`/api/events/${EVENT_ID}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(afterResponse.status(), await afterResponse.text()).toBe(200);
    expect((await afterResponse.json()).event.title).toBe(originalTitle);
  });


  test("read-only organizer cannot publish, archive, or change modules through direct APIs", async ({ page }) => {
    const readOnlyToken = await login(page, "org1.scanner@eventpass.test");
    const ownerToken = await login(page, EMAIL);
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const readOnlyAuth = { Authorization: `Bearer ${readOnlyToken}` };

    const beforeResponse = await page.request.get(`/api/events/${EVENT_ID}`, { headers: auth });
    expect(beforeResponse.status(), await beforeResponse.text()).toBe(200);
    const beforeEvent = (await beforeResponse.json()).event;
    const modulesBeforeResponse = await page.request.get(`/api/events/${EVENT_ID}/modules`, { headers: auth });
    expect(modulesBeforeResponse.status(), await modulesBeforeResponse.text()).toBe(200);
    const modulesBefore = (await modulesBeforeResponse.json()).modules;

    const publish = await page.request.post(`/api/events/${EVENT_ID}/publish`, { headers: readOnlyAuth });
    expect(publish.status(), await publish.text()).toBe(404);

    const archive = await page.request.delete(`/api/events/${EVENT_ID}`, { headers: readOnlyAuth });
    expect(archive.status(), await archive.text()).toBe(404);

    const changeModule = await page.request.put(`/api/events/${EVENT_ID}/modules/REGISTRATION`, {
      headers: readOnlyAuth,
      data: { enabled: false },
    });
    expect(changeModule.status(), await changeModule.text()).toBe(404);

    const afterResponse = await page.request.get(`/api/events/${EVENT_ID}`, { headers: auth });
    expect(afterResponse.status(), await afterResponse.text()).toBe(200);
    const afterEvent = (await afterResponse.json()).event;
    expect(afterEvent.status).toBe(beforeEvent.status);
    expect(afterEvent.archivedAt).toBe(beforeEvent.archivedAt);

    const modulesAfterResponse = await page.request.get(`/api/events/${EVENT_ID}/modules`, { headers: auth });
    expect(modulesAfterResponse.status(), await modulesAfterResponse.text()).toBe(200);
    expect((await modulesAfterResponse.json()).modules).toEqual(modulesBefore);
  });


  test("event list API failures are announced accessibly and recover through retry", async ({ page }) => {
    const token = await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route("**/api/events?*", async (route) => {
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected event list failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/organizer/events");
    await expect(page.getByText("Couldn't load your events.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Couldn't load your events.");
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    const failedRequests = requests;
    allowRecovery = true;
    await retry.click();
    await expect.poll(() => requests, { timeout: 5_000 }).toBe(failedRequests + 1);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Events", exact: true })).toBeVisible();
  });


  test("organizer exhibition list API failures are announced and recover through retry", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route(/\/api\/exhibitions\/overview(?:\?.*)?$/, async (route) => {
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected exhibition list failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/organizer/exhibitions");
    await expect(page.getByText("Couldn't load your exhibitions.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Couldn't load your exhibitions.");
    const failedRequests = requests;
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    allowRecovery = true;
    await retry.click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Exhibitions", exact: true })).toBeVisible();
  });

  test("organizer visitor list API failures are announced and recover through retry", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route(/\/api\/bookings\/visitors(?:\?.*)?$/, async (route) => {
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected visitor list failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/organizer/visitors");
    await expect(page.getByText("Could not load visitors.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Could not load visitors.");
    const failedRequests = requests;
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    allowRecovery = true;
    await retry.click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Visitors", exact: true })).toBeVisible();
  });



  test("organizer exhibitor list API failures are announced and recover through retry", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route(/\/api\/exhibitions\/exhibitors(?:\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected organizer exhibitor list failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/organizer/exhibitors");
    await expect(page.getByText("Couldn't load exhibitors.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Couldn't load exhibitors.");
    const failedRequests = requests;
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    allowRecovery = true;
    await retry.click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Exhibitors", exact: true })).toBeVisible();
  });

  test("organizer ticket sales API failures are announced and recover through retry", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route("**/api/bookings/ticket-types**", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected ticket sales list failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/organizer/tickets");
    await expect(page.getByText(/Couldn't load ticket sales\./)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Couldn't load ticket sales.");
    const failedRequests = requests;
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    allowRecovery = true;
    await retry.click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Tickets", exact: true })).toBeVisible();
  });


  test("organizer registrations list API failures are announced and recover through retry", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route(/\/api\/organizer\/registrations(?:\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected organizer registrations list failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/organizer/registrations");
    await expect(page.getByRole("heading", { name: "Couldn't load registrations" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toBeVisible();
    const failedRequests = requests;
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    allowRecovery = true;
    await retry.click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Registrations", exact: true })).toBeVisible();
  });

  
  test("event analytics distinguishes event-list API failures from a genuinely empty list", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route((url) => url.pathname === "/api/events", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected organizer event list failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/organizer/event-analytics");
    await expect(page.getByRole("heading", { name: "Couldn't load events" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Please try again.");
    await expect(page.getByText("No events yet")).toHaveCount(0);

    const failedRequests = requests;
    allowRecovery = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText(/No events yet|Event analytics/).first()).toBeVisible();
  });


  test("venue management shows a recoverable error instead of a false empty state", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;
    await page.route((url) => url.pathname === "/api/venues" && url.searchParams.get("pageSize") === "25", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Injected venue list failure" }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ venues: [] }) });
    });

    await page.goto("/organizer/venues");
    await expect(page.getByRole("heading", { name: "Could not load venues" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("Venue data could not be loaded.");
    await expect(page.getByText("No venues yet")).toHaveCount(0);

    const failedRequests = requests;
    allowRecovery = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("No venues yet")).toBeVisible();
  });

});

test.describe("Universal Event overview module loading recovery", () => {
  test("announces a failed module-list request and recovers through retry", async ({ page }) => {
    await login(page);
    let requests = 0;
    let allowRecovery = false;

    await page.route(/\/api\/events\/[^/]+\/modules(?:\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      requests += 1;
      if (!allowRecovery) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Injected event-module failure" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          modules: [{ id: "e2e-ticketing-module", eventId: EVENT_ID, moduleType: "TICKETING", enabled: true }],
        }),
      });
    });

    await page.goto("/organizer/events/" + EVENT_ID);
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("Could not load event features.", { timeout: 15_000 });
    await expect(page.getByText("No optional features are turned on yet")).toHaveCount(0);

    const failedRequests = requests;
    allowRecovery = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => requests, { timeout: 10_000 }).toBeGreaterThan(failedRequests);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("Ticketing", { exact: true })).toBeVisible();
  });
});
