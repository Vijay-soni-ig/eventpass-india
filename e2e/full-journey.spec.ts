import { randomUUID } from "node:crypto";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { pickPlace } from "./helpers/location";

/**
 * The whole journey with brand-new accounts and no seeded event, through the screens people use:
 * an organizer signs up and onboards, creates and publishes; a visitor finds the event and books; an exhibitor
 * applies and is approved; the visitor is checked in at the door and captured as a lead; the organizer's numbers agree.
 * A second journey publishes a wizard-made exhibition from its Overview and books a ticket for it.
 */

const PASSWORD = "Journey#Pass2026";
/** On a real server the API has its own address (scripts/server-check); in development it answers on the site's. */
const API = process.env.E2E_API_URL ?? "";

async function signUp(request: APIRequestContext, role: "organizer" | "visitor" | "exhibitor", label: string) {
  const email = `journey-${role}-${label}@example.com`;
  const res = await request.post(API + "/api/auth/signup", {
    data: { acceptedTerms: true, email, password: PASSWORD, fullName: `Journey ${role} ${label}`, userType: role },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as { token: string };
  return { email, token: body.token, name: `Journey ${role} ${label}` };
}

/** A browser page signed in as the given account. */
async function pageAs(browser: Browser, token: string): Promise<Page> {
  const context = await browser.newContext();
  await context.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);
  return context.newPage();
}

/** The four onboarding steps, with only what they require (the "about your events" step is skipped). */
async function onboard(page: Page, organization: string, place: { state: string; city: string }) {
  await page.goto("/onboarding");
  await page.getByLabel("Organization name *").fill(organization);
  await page.getByLabel("Business type *").click();
  await page.getByRole("option", { name: "LLP" }).click();
  await page.getByLabel("Business address *").fill(`12 Main Road, ${place.city} 380009`);
  await pickPlace(page, { country: "India", ...place });
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Organization branding" })).toBeVisible();
  await page.getByLabel("About your organization *").fill("We run talks, workshops and trade shows.");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "About your events" })).toBeVisible();
  await page.getByRole("button", { name: "Skip this step" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Create your organizer page" })).toBeVisible();
  await page.getByRole("button", { name: "Save organizer page" }).click();
  await expect(page).toHaveURL(/\/organizer$/);
}

/** An Indian calendar day, today being 0. Tickets are only scanned from the event's first day. */
const isoDay = (daysAhead: number) => new Date(Date.now() + 5.5 * 3_600_000 + daysAhead * 86_400_000).toISOString().slice(0, 10);

test.describe("Full journey with new accounts", () => {
  test("conference: create → publish → book → apply → check in → lead → numbers agree", async ({ browser, request }) => {
    test.setTimeout(240_000);
    const run = randomUUID().slice(0, 8);
    const title = `Journey Summit ${run}`;

    // --- Organizer: onboard, create, tickets, modules, publish --------------------------------------------------
    const organizer = await signUp(request, "organizer", run);
    const org = await pageAs(browser, organizer.token);
    await onboard(org, `Journey Live ${run}`, { state: "Gujarat", city: "Ahmedabad" });

    await org.goto("/organizer/events/new");
    await org.getByRole("button", { name: /^Conference/ }).click();
    await org.locator("#event-title").fill(title);
    await org.locator("#event-description").fill("A one-day summit: talks, workshops and an expo floor.");
    await org.locator("#event-venue").fill("Journey Convention Hall");
    await org.locator("#event-start-date").fill(isoDay(0));
    await org.locator("#event-end-date").fill(isoDay(0));
    await org.getByRole("button", { name: "Save draft" }).click();
    await expect(org).toHaveURL(/\/organizer\/events\/[0-9a-f-]{36}$/);
    const eventId = org.url().split("/").pop()!;

    // A small free ticket: the per-order limit follows the capacity, so nothing has to be corrected by hand.
    await org.goto(`/organizer/events/${eventId}/tickets`);
    await org.getByRole("button", { name: "Add ticket type" }).first().click();
    const dialog = org.getByRole("dialog");
    await dialog.getByLabel("Ticket name").fill("Community pass");
    await dialog.getByLabel("Price (INR)").fill("0");
    await dialog.getByLabel("Capacity").fill("3");
    await expect(dialog.getByLabel("Maximum per order")).toHaveValue("3");
    await dialog.getByRole("button", { name: "Create ticket type" }).click();
    await expect(org.getByRole("dialog")).toHaveCount(0);

    // Check-in, exhibitors and leads are added from the module picker.
    await org.goto(`/organizer/events/${eventId}/edit`);
    for (const name of ["Check-in", "Exhibitors", "Leads"]) {
      await org.getByText("Search and add features").first().click();
      const added = org.waitForResponse((r) => r.url().includes(`/api/events/${eventId}/modules`) && r.request().method() !== "GET");
      await org.getByRole("option", { name: new RegExp(`^${name}`) }).first().click();
      expect((await added).ok()).toBeTruthy();
      await org.keyboard.press("Escape");
    }

    await org.goto(`/organizer/events/${eventId}`);
    await org.getByRole("button", { name: "Publish", exact: true }).click();
    const share = org.getByRole("dialog");
    await expect(share.getByText("Your event is live")).toBeVisible();
    // Exhibitors get a link to apply from, although this is not an exhibition.
    await expect(share.getByText(`/exhibitor-dashboard/discover/${eventId}`)).toBeVisible();
    await share.getByRole("button", { name: "Close" }).first().click();

    // --- Visitor: find it, book the free pass -------------------------------------------------------------------
    const visitor = await signUp(request, "visitor", run);
    const vis = await pageAs(browser, visitor.token);
    await vis.goto(`/events?q=${encodeURIComponent(title)}`);
    await vis.locator(`a[href*="/event/${eventId}"]`).first().click();
    await expect(vis).toHaveURL(new RegExp(`/event/${eventId}`));
    // A new organizer's page is private, so the event page does not link to it.
    await expect(vis.getByRole("link", { name: "View organizer" })).toHaveCount(0);
    await vis.goto(`/event/${eventId}/tickets`);
    await vis.getByRole("button", { name: /Community pass/ }).first().click();
    await vis.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(vis.getByLabel("Full name")).toHaveValue(visitor.name);
    await vis.getByRole("button", { name: /^Get free ticket/ }).click();
    await expect(vis.getByRole("heading", { name: "Ticket confirmed" })).toBeVisible();
    const mine = (await (await request.get(API + "/api/event-tickets/mine", { headers: { Authorization: `Bearer ${visitor.token}` } })).json()) as { tickets: Array<{ id: string; eventId: string; ticketCode: string }> };
    const ticket = mine.tickets.find((t) => t.eventId === eventId)!;
    expect(ticket, "the visitor holds a ticket for the new event").toBeTruthy();
    const pdf = await request.get(`${API}/api/event-tickets/${ticket.id}/pdf`, { headers: { Authorization: `Bearer ${visitor.token}` } });
    expect(pdf.status(), "the ticket downloads as a PDF").toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

    // --- Exhibitor: apply from the event's exhibitor page; organizer approves -----------------------------------
    const exhibitor = await signUp(request, "exhibitor", run);
    const exh = await pageAs(browser, exhibitor.token);
    await exh.goto(`/exhibitor-dashboard/discover/${eventId}`);
    // A brand-new account has no business name yet: the apply page asks for it, saves it, then applies.
    await exh.getByLabel("Business name").fill(`Journey Exhibits ${run}`);
    await exh.getByRole("button", { name: "Apply to exhibit" }).click();
    await expect(exh).toHaveURL(/\/exhibitor-dashboard\/event-applications/);
    await expect(exh.getByText(title)).toBeVisible();

    await org.goto(`/organizer/events/${eventId}/exhibitor-applications`);
    await org.getByRole("button", { name: "Approve" }).click();
    await expect(org.getByText("Confirmed", { exact: true }).last()).toBeVisible();

    // --- Door: the organizer checks the visitor in by ticket code -----------------------------------------------
    await org.goto("/organizer/checkin");
    await expect(org.getByRole("combobox", { name: "Event" })).toContainText(title);
    await org.getByRole("tab", { name: "Find a ticket" }).click();
    const find = org.getByRole("tabpanel").locator("input").first();
    await find.fill(ticket.ticketCode);
    await find.press("Enter");
    await org.getByRole("tabpanel").getByRole("button", { name: /Check in/ }).first().click();
    await expect(org.getByRole("heading", { name: "Checked in", exact: true })).toBeVisible();
    // The counts above the scanner move with the scan.
    await expect(org.getByLabel("Check-in summary")).toContainText("100%");

    // --- Visitor still has a code to show at the stalls ---------------------------------------------------------
    await vis.goto("/my-tickets");
    await expect(vis.getByRole("tab", { name: /Upcoming/ })).toContainText("1");
    await vis.getByRole("link", { name: `Show ticket for ${title}` }).click();
    await expect(vis.locator("img[alt^='QR code for']")).toBeVisible();
    const qr = (await (await request.get(`${API}/api/event-tickets/${ticket.id}/qr`, { headers: { Authorization: `Bearer ${visitor.token}` } })).json()) as { payload: string };
    expect(qr.payload).toBeTruthy();

    // --- Exhibitor scans the checked-in visitor --------------------------------------------------------------
    await exh.goto("/exhibitor-dashboard/leads/capture");
    await exh.getByRole("combobox", { name: "Where you're exhibiting" }).click();
    await exh.getByRole("option", { name: new RegExp(title) }).click();
    await exh.getByRole("tab", { name: "Paste code" }).click();
    await exh.getByPlaceholder("Paste the text from the ticket's QR code").fill(qr.payload);
    await exh.getByRole("button", { name: "Add visitor" }).click();
    await expect(exh.getByText("Visitor added", { exact: true })).toBeVisible({ timeout: 15_000 });

    // --- The organizer's numbers agree -------------------------------------------------------------------------
    const orgHeaders = { Authorization: `Bearer ${organizer.token}` };
    const analytics = await (await request.get(`${API}/api/organizer/event-analytics/${eventId}`, { headers: orgHeaders })).json();
    expect(analytics.tickets.total).toBe(1);
    expect(analytics.tickets.used).toBe(1);
    expect(analytics.checkIns.total).toBe(1);
    const leads = await (await request.get(`${API}/api/event-leads?eventId=${eventId}`, { headers: orgHeaders })).json();
    expect(leads.pagination.total).toBe(1);
    await org.goto(`/organizer/events/${eventId}`);
    await expect(org.getByText("of 1 tickets")).toBeVisible();
  });

  test("exhibition: wizard → publish from Overview → visitors can book", async ({ browser, request }) => {
    test.setTimeout(180_000);
    const run = randomUUID().slice(0, 8);
    const name = `Journey Expo ${run}`;

    const organizer = await signUp(request, "organizer", `expo-${run}`);
    const org = await pageAs(browser, organizer.token);
    await onboard(org, `Journey Expos ${run}`, { state: "Gujarat", city: "Surat" });

    await org.goto("/organizer/events/new");
    await org.getByRole("button", { name: /^Exhibition/ }).click();
    await org.locator("#exhibition-name").fill(name);
    await org.locator("#exhibition-category").click();
    await org.getByRole("option").first().click();
    await org.getByRole("button", { name: "Next" }).click();
    await org.locator("#exhibition-venue").fill("Journey Exhibition Centre");
    await org.locator("#exhibition-start-date").fill(isoDay(40));
    await org.locator("#exhibition-end-date").fill(isoDay(42));
    await org.getByRole("button", { name: "Next" }).click();
    await org.locator("#ticket-price-0").fill("0");
    await org.locator("#ticket-quantity-0").fill("100");
    // A second ticket for all three days. Stalls are not part of creating the exhibition.
    await org.getByRole("button", { name: "Add ticket type" }).click();
    await org.locator("#ticket-name-1").fill("Season Pass");
    await org.locator("#ticket-price-1").fill("0");
    await org.locator("#ticket-quantity-1").fill("50");
    await org.locator("#ticket-days-1").click();
    await org.getByRole("option", { name: "All days" }).click();
    await org.getByRole("button", { name: "Create exhibition" }).click();
    await expect(org).toHaveURL(/\/organizer\/events\/[0-9a-f-]{36}$/);
    const eventId = org.url().split("/").pop()!;

    await org.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(org.getByRole("dialog").getByText("Your event is live")).toBeVisible();
    await org.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
    // The exhibition itself is live, not only its event: its own screens say Published and offer no Publish.
    const exhibitionId = ((await (await request.get(`${API}/api/events/${eventId}`, { headers: { Authorization: `Bearer ${organizer.token}` } })).json()) as { event: { exhibition: { id: string } } }).event.exhibition.id;
    await org.goto(`/organizer/exhibitions/${exhibitionId}/applications`);
    await expect(org.getByText("Published", { exact: true })).toBeVisible();
    await expect(org.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);

    // Stalls are added in the Stalls section, many at once.
    await org.goto(`/organizer/exhibitions/${exhibitionId}/stalls`);
    await org.getByRole("button", { name: "Add stall" }).first().click();
    await org.getByLabel("How many").fill("6");
    await org.getByLabel("Size").fill("4x4m");
    await org.getByLabel("Price (₹)").fill("15000");
    await org.getByRole("dialog").getByRole("button", { name: "Add 6 stalls" }).click();
    await expect(org.getByText("6 stalls added")).toBeVisible();
    await expect(org.getByText("S-06", { exact: true }).first()).toBeVisible();

    const visitor = await signUp(request, "visitor", `expo-${run}`);
    const vis = await pageAs(browser, visitor.token);
    await vis.goto(`/event/${eventId}/tickets`);
    await vis.getByRole("button", { name: /General Entry/ }).first().click();
    await expect(vis.getByText("Online ticket booking is not available")).toHaveCount(0);
    await vis.locator(`input[name="visit-date"][value="${isoDay(41)}"]`).check({ force: true });
    await vis.getByRole("button", { name: "Continue", exact: true }).click();
    await vis.getByRole("button", { name: /^Get free ticket/ }).click();
    await expect(vis.getByRole("heading", { name: "Ticket confirmed" })).toBeVisible();

    // The pass is for every day, so no day is asked.
    await vis.goto(`/event/${eventId}/tickets`);
    await vis.getByRole("button", { name: /Season Pass/ }).first().click();
    await expect(vis.locator('input[name="visit-date"]')).toHaveCount(0);
    await vis.getByRole("button", { name: "Continue", exact: true }).click();
    await vis.getByRole("button", { name: /^Get free ticket/ }).click();
    await expect(vis.getByRole("heading", { name: "Ticket confirmed" })).toBeVisible();
    const mine = (await (await request.get(`${API}/api/event-tickets/mine`, { headers: { Authorization: `Bearer ${visitor.token}` } })).json()) as { tickets: { ticketTypeName: string; visitDate: string | null }[] };
    expect(mine.tickets.map((ticket) => [ticket.ticketTypeName, ticket.visitDate?.slice(0, 10) ?? null]).sort()).toEqual([["General Entry", isoDay(41)], ["Season Pass", null]]);
  });
});
