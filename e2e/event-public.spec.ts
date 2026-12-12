import { plantEmailLoginCode } from "./helpers/emailCode";
import { test, expect } from "@playwright/test";

const EVENT_ID = "e2e-public-event-001";
const EVENT_TITLE = "E2E Public Conference 2026";
const HIDDEN_EVENT_ID = "e2e-hidden-event-001";

test.describe("Universal public Event", () => {
  test("discovers a published event and opens its detail page", async ({ page }) => {
    await page.goto("/events");
    await expect(page.getByRole("heading", { name: "Find events worth attending" })).toBeVisible();

    const eventCard = page.getByRole("heading", { name: EVENT_TITLE });
    await expect(eventCard).toBeVisible();

    await eventCard.click();
    await expect(page).toHaveURL(new RegExp("/event/" + EVENT_ID + "$"));
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();
    // Venue and city may appear in both the hero and event-details section.
    await expect(page.getByText("E2E Convention Centre, Ahmedabad").first()).toBeVisible();
    // The genre shows beside the category, and links to more events of that genre.
    await expect(page.getByText("E2E Keynotes", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "E2E Keynotes events" })).toHaveAttribute("href", /genreId=e2e-genre-keynotes/);
    // And the languages it is held in.
    await expect(page.getByText("E2E Konkani", { exact: true })).toBeVisible();
    // Its format (session style) shows too.
    await expect(page.getByText("E2E Panel", { exact: true })).toBeVisible();

    // The public API only returns enabled modules (no `enabled` flag); the page
    // must still treat TICKETING as on and offer the ticket entry point.
    await expect(page.getByRole("link", { name: /View tickets|View ticket options/ })).toBeVisible();

    // Universal events must stay on the universal public surface and must
    // not fall back to an Exhibition-only route or CTA.
    await expect(page.getByRole("link", { name: "Open Exhibition" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Legacy exhibition/i })).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/exhibition\//);
  });

  test("the event page has a breadcrumb that leads back to the list and ends on the event", async ({ page }) => {
    await page.goto("/event/" + EVENT_ID);
    const crumbs = page.getByRole("navigation", { name: "breadcrumb" });
    await expect(crumbs.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("href", "/");
    await expect(crumbs.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("href", "/events");
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText(EVENT_TITLE);
    await expect(page.locator('script[data-structured-data="event-breadcrumb"]')).toBeAttached();
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    const list = ld.map((t) => JSON.parse(t)).find((d) => d["@type"] === "BreadcrumbList");
    expect(list.itemListElement.at(-1).name).toBe(EVENT_TITLE);
    expect(list.itemListElement.map((i: { position: number }) => i.position)).toEqual(list.itemListElement.map((_: unknown, i: number) => i + 1));
  });

  test("the event page publishes its details as schema.org Event data", async ({ page }) => {
    await page.goto("/event/" + EVENT_ID);
    const script = page.locator('script[data-structured-data="event-details"]');
    await expect(script).toBeAttached();
    const data = JSON.parse((await script.textContent()) ?? "{}");
    expect(data["@type"]).toBe("Event");
    expect(data.name).toBe(EVENT_TITLE);
    expect(data.url).toContain("/event/" + EVENT_ID);
    expect(data.organizer.name).toBeTruthy();
  });

  test("discovery cards show ticket prices and the list can be narrowed to exhibitions", async ({ page }) => {
    await page.goto("/events");
    // The seeded universal conference sells only free tickets.
    const card = page.locator("a", { has: page.getByRole("heading", { name: EVENT_TITLE }) });
    await expect(card.getByTestId("event-card-price")).toHaveText("Free");
    await expect(page.getByText(/^\d+ events?$/)).toBeVisible();

    await page.getByLabel("Event type").click();
    await page.getByRole("option", { name: "Exhibition", exact: true }).click();
    await expect(page).toHaveURL(/eventType=EXHIBITION/);
    const linkedCard = page.locator("a", { has: page.getByRole("heading", { name: "E2E Linked Exhibition Event 2026" }) });
    await expect(linkedCard).toBeVisible();
    await expect(linkedCard.getByTestId("event-card-price")).toHaveText("From ₹250");
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toHaveCount(0);
    await expect(page.getByText(/^\d+ exhibitions?$/)).toBeVisible();
  });

  test("reads linked Exhibition tickets through the canonical Event surface", async ({ page, request }) => {
    const detail = await request.get("/api/public/events/e2e-linked-event-001");
    expect(detail.ok()).toBeTruthy();
    const payload = await detail.json();
    expect(payload.event.id).toBe("e2e-linked-event-001");
    expect(payload.linkedExhibitionId).toBe("e2e-linked-exhibition-001");

    const tickets = await request.get("/api/public/events/e2e-linked-event-001/tickets");
    expect(tickets.ok()).toBeTruthy();
    const ticketPayload = await tickets.json();
    expect(ticketPayload.legacyExhibitionId).toBe("e2e-linked-exhibition-001");
    expect(ticketPayload.ticketTypes.some((ticket) => ticket.id === "e2e-linked-exhibition-ticket-001")).toBeTruthy();

    await page.goto("/event/e2e-linked-event-001");
    await expect(page.getByRole("heading", { name: "E2E Linked Exhibition Event 2026" })).toBeVisible();
    await expect(page.getByText("E2E Linked Visitor Pass", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "View exhibition tickets", exact: true })).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/exhibition\//);

    // One event page, one ticket checkout: "View tickets" opens it directly.
    await page.getByRole("link", { name: "View tickets", exact: true }).first().click();
    await expect(page).toHaveURL(/\/event\/e2e-linked-event-001\/tickets$/);
  });

  test("routes confirmed linked Event registration to canonical Event tickets", async ({ page }) => {
    const eventResponse = await page.request.get("/api/public/events/e2e-linked-event-001");
    expect(eventResponse.ok()).toBeTruthy();
    const eventPayload = await eventResponse.json();
    eventPayload.event.moduleEnablements = [
      ...(eventPayload.event.moduleEnablements ?? []).filter(
        (module) => !["REGISTRATION", "TICKETING"].includes(module.moduleType),
      ),
      { moduleType: "REGISTRATION" },
      { moduleType: "TICKETING" },
    ];

    await page.route("**/api/public/events/e2e-linked-event-001", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(eventPayload),
      });
    });
    await page.route("**/api/registrations", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          registration: {
            id: "e2e-registration-001",
            status: "CONFIRMED",
            fullName: "E2E Registration Visitor",
            email: "e2e-registration@example.com",
          },
        }),
      });
    });

    await page.goto("/event/e2e-linked-event-001/register");
    await expect(page.getByRole("heading", { name: "E2E Linked Exhibition Event 2026" })).toBeVisible();
    await page.getByLabel("Full name").fill("E2E Registration Visitor");
    await page.getByLabel("Email").fill("e2e-registration@example.com");
    await page.getByLabel(/consent/i).check();
    await page.getByRole("button", { name: "Complete registration" }).click();

    await expect(page.getByRole("heading", { name: "You're registered" })).toBeVisible();
    await page.getByRole("link", { name: "Continue to tickets" }).click();
    await expect(page).toHaveURL(/\/event\/e2e-linked-event-001\/tickets\?registration=e2e-registration-001$/);
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();
  });

  test("public event payload carries the SEO fields the detail page reads", async ({ request }) => {
    const response = await request.get("/api/public/events/" + EVENT_ID);
    expect(response.ok()).toBeTruthy();
    const { event } = await response.json();
    for (const key of ["seoTitle", "seoDescription", "seoImageUrl"]) {
      expect(Object.prototype.hasOwnProperty.call(event, key), key).toBeTruthy();
    }
  });

  test("opens universal ticketing without an Exhibition dependency", async ({ page, request }) => {
    const response = await request.get("/api/public/events/" + EVENT_ID + "/tickets");
    expect(response.ok()).toBeTruthy();
    const payload = await response.json();
    expect(payload.event.id).toBe(EVENT_ID);
    expect(payload.ticketTypes).toHaveLength(1);
    expect(payload.ticketTypes[0].name).toBe("E2E Free Visitor Pass");
    expect(payload.ticketTypes[0].soldOut).toBe(false);

    await page.goto("/event/" + EVENT_ID + "/tickets");
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();
    await expect(page.getByText("E2E Free Visitor Pass", { exact: true }).first()).toBeVisible();
    await expect(page.locator("main").getByText("Free", { exact: true }).first()).toBeVisible();
    await expect(page).not.toHaveURL(/\/exhibition\//);
  });

  test("marks the unused legacy event discovery API as deprecated", async ({ request }) => {
    const response = await request.get("/api/public/discover?type=events&page=1&limit=1");
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["deprecation"]).toBe("true");
    expect(response.headers()["link"]).toContain("</api/public/events>");
  });

  test("preserves legacy /exhibitions search and category query compatibility", async ({ page, request }) => {
    await page.goto("/exhibitions?search=" + encodeURIComponent(EVENT_TITLE));
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    const categoryResponse = await request.get("/api/public/events/" + EVENT_ID);
    expect(categoryResponse.ok()).toBeTruthy();
    const { event } = await categoryResponse.json();
    expect(event.category?.id).toBeTruthy();

    await page.goto("/exhibitions?category=" + encodeURIComponent(event.category.id));
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    // The compatibility URL must use the Universal Event discovery surface,
    // not render the removed legacy Exhibition listing.
    await expect(page.getByRole("heading", { name: "Find events worth attending" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Legacy exhibitions" })).toHaveCount(0);
  });

  test("searches and filters the public discovery list", async ({ page, request }) => {
    await page.goto("/events");
    await page.getByRole("textbox", { name: "Search events" }).fill(EVENT_TITLE);
    await page.getByRole("button", { name: "Search", exact: true }).click();

    await expect(page).toHaveURL(/q=E2E/);
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    const response = await request.get("/api/public/events?q=" + encodeURIComponent(EVENT_TITLE));
    expect(response.ok()).toBeTruthy();
    const payload = await response.json();
    expect(payload.events).toHaveLength(1);
    expect(payload.events[0].id).toBe(EVENT_ID);
  });

  test("filters the discovery list by category and city without per-keystroke requests", async ({ page, request }) => {
    const detail = await request.get("/api/public/events/" + EVENT_ID);
    expect(detail.ok()).toBeTruthy();
    const { event } = await detail.json();
    expect(event.category?.id).toBeTruthy();
    expect(event.city).toBe("Ahmedabad");

    await page.goto("/events");
    await page.getByRole("combobox", { name: "Filter by category" }).click();
    await page.getByRole("option", { name: event.category.name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp("categoryId=" + event.category.id));

    // The category has genres, so a Genre filter appears; the event's genre narrows the list and shows as a chip.
    expect(event.genre?.id).toBeTruthy();
    await page.getByRole("combobox", { name: "Genre" }).click();
    await page.getByRole("option", { name: event.genre.name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp("genreId=" + event.genre.id));
    await expect(page.getByRole("button", { name: "Remove filter " + event.genre.name })).toBeVisible();
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    // The Language filter narrows to events held in that language, and shows as a chip.
    await page.getByRole("combobox", { name: "Language" }).click();
    await page.getByRole("option", { name: "E2E Konkani", exact: true }).click();
    await expect(page).toHaveURL(/languageId=e2e-language-konkani/);
    await expect(page.getByRole("button", { name: "Remove filter E2E Konkani" })).toBeVisible();
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    // The Format filter narrows to events of that session style, and shows as a chip.
    await page.getByRole("combobox", { name: "Format" }).click();
    await page.getByRole("option", { name: "E2E Panel", exact: true }).click();
    await expect(page).toHaveURL(/formatId=e2e-format-panel/);
    await expect(page.getByRole("button", { name: "Remove filter E2E Panel" })).toBeVisible();
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    // The city filter is a searchable list of the cities that have events: type to narrow it, then pick one.
    await page.getByRole("combobox", { name: "Filter by city" }).click();
    await page.getByPlaceholder("Search cities").fill("Ahmed");
    await page.getByRole("option", { name: /^Ahmedabad/ }).click();
    await expect(page).toHaveURL(/categoryId=.*city=Ahmedabad|city=Ahmedabad.*categoryId=/);
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();
  });

  test("the Where filter keeps in-person events for In person and drops them for Online", async ({ page }) => {
    await page.goto("/events?attendance=in_person");
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();

    await page.goto("/events");
    await page.getByRole("combobox", { name: "Where" }).click();
    await page.getByRole("option", { name: "Online", exact: true }).click();
    await expect(page).toHaveURL(/attendance=online/);
    await expect(page.getByRole("button", { name: "Remove filter Online" })).toBeVisible();
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toHaveCount(0);

    // An unknown value in the address bar is ignored rather than failing the list.
    await page.goto("/events?attendance=sideways");
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();
  });

  test("does not expose an unpublished event through the public detail route", async ({ page, request }) => {
    const publicResponse = await request.get("/api/public/events/" + EVENT_ID);
    expect(publicResponse.ok()).toBeTruthy();

    const hiddenResponse = await request.get("/api/public/events/" + HIDDEN_EVENT_ID);
    expect(hiddenResponse.status()).toBe(404);

    await page.goto("/event/" + HIDDEN_EVENT_ID);
    await expect(page.getByRole("heading", { name: "Event not found" })).toBeVisible();
  });

  test("preserves a confirmed registration through universal ticket reservation", async ({ page }) => {
    const eventResponse = await page.request.get("/api/public/events/" + EVENT_ID);
    const eventText = await eventResponse.text();
    expect(eventResponse.ok(), eventText).toBeTruthy();
    const eventPayload = JSON.parse(eventText);
    eventPayload.event.moduleEnablements = [
      ...(eventPayload.event.moduleEnablements ?? []).filter(
        (module: { moduleType: string }) => !["REGISTRATION", "TICKETING"].includes(module.moduleType),
      ),
      { moduleType: "REGISTRATION" },
      { moduleType: "TICKETING" },
    ];

    const visitorEmail = `event-registration-${Date.now()}@example.com`;
    const signup = await page.request.post("/api/auth/signup", {
      data: { acceptedTerms: true,
        email: visitorEmail,
        password: "TestPassword123!",
        fullName: "E2E Registered Visitor",
        userType: "visitor",
      },
    });
    const signupText = await signup.text();
    expect(signup.status(), signupText).toBe(201);
    const { token } = JSON.parse(signupText) as { token: string };
    await page.addInitScript((value) => localStorage.setItem("eventpass_token", value), token);

    const registrationId = "00000000-0000-4000-8000-000000000123";
    const reservationId = "00000000-0000-4000-8000-000000000124";
    let submittedReservation: Record<string, unknown> | undefined;

    await page.route(`**/api/public/events/${EVENT_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(eventPayload),
      });
    });
    await page.route("**/api/registrations", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const submitted = route.request().postDataJSON();
      expect(submitted.eventId).toBe(EVENT_ID);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          registration: {
            id: registrationId,
            status: "CONFIRMED",
            fullName: submitted.fullName,
            email: submitted.email,
          },
        }),
      });
    });
    await page.route("**/api/event-ticket-reservations", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      submittedReservation = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          reservation: { id: reservationId, expiresAt: new Date(Date.now() + 600_000).toISOString() },
          expiresInSeconds: 600,
        }),
      });
    });
    await page.route("**/api/event-ticket-orders", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          order: { id: "e2e-event-registration-order", status: "PAID" },
          payment: { id: "e2e-event-registration-payment", status: "paid" },
          checkout: null,
        }),
      });
    });

    const authReady = page.waitForResponse((response) => response.url().endsWith("/api/auth/me"));
    await page.goto(`/event/${EVENT_ID}/register`);
    expect((await authReady).ok()).toBeTruthy();
    await expect(page.getByRole("heading", { name: EVENT_TITLE })).toBeVisible();
    // A signed-in visitor does not retype who they are.
    await expect(page.getByLabel("Full name")).toHaveValue("E2E Registered Visitor");
    await expect(page.getByLabel("Email")).toHaveValue(visitorEmail);
    await page.getByLabel(/consent/i).check();
    await page.getByRole("button", { name: "Complete registration" }).click();
    await expect(page.getByRole("heading", { name: "You're registered" })).toBeVisible();
    await expect(page.getByRole("link", { name: "View my registrations" })).toHaveAttribute("href", "/my-tickets");
    await page.getByRole("link", { name: "Continue to tickets" }).click();

    await expect(page).toHaveURL(new RegExp(`/event/${EVENT_ID}/tickets\\?registration=${registrationId}$`));
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();
    await page.getByRole("button", { name: /E2E Free Visitor Pass/i }).first().click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByLabel("Full name")).toBeVisible();
    await page.getByLabel("Full name").fill("E2E Registered Visitor");
    await page.getByLabel("Email").fill(visitorEmail);
    await page.getByRole("button", { name: /Continue to payment|Get free ticket/ }).click();

    await expect(page.getByRole("heading", { name: "Ticket confirmed" })).toBeVisible();
    expect(submittedReservation?.registrationId).toBe(registrationId);
    expect(submittedReservation?.quantity).toBe(1);
  });

  test("a guest keeps ticket, quantity and registration context when they choose to sign in instead", async ({ page }) => {
    const registrationId = "00000000-0000-4000-8000-000000000125";
    const ticketResponse = await page.request.get(`/api/public/events/${EVENT_ID}/tickets`);
    expect(ticketResponse.ok()).toBeTruthy();
    const ticketPayload = await ticketResponse.json();
    const selectedTicketId = ticketPayload.ticketTypes[0].id as string;

    await page.goto(`/event/${EVENT_ID}/tickets?registration=${registrationId}`);
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();
    await page.getByRole("button", { name: /E2E Free Visitor Pass/i }).first().click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();

    // Guests are no longer bounced to sign-up: they stay in checkout and can confirm their email.
    await expect(page.getByRole("heading", { name: "Confirm your email to get your tickets" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue to payment|Get free ticket/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Have an account? Sign in" }).click();

    const authUrl = new URL(page.url());
    expect(authUrl.pathname).toBe("/auth");
    const redirect = new URL(authUrl.searchParams.get("redirect") ?? "", "http://localhost");
    expect(redirect.pathname).toBe(`/event/${EVENT_ID}/tickets`);
    expect(redirect.searchParams.get("registration")).toBe(registrationId);
    expect(redirect.searchParams.get("ticket")).toBe(selectedTicketId);
    expect(redirect.searchParams.get("quantity")).toBe("1");
  });

  test("a guest gets a free ticket by confirming their email with a code, without creating a password", async ({ page }) => {
    const guestEmail = `e2e-guest-${Date.now()}@example.com`;
    await page.goto(`/event/${EVENT_ID}/tickets`);
    await expect(page.getByRole("heading", { name: "Get your tickets" })).toBeVisible();
    await page.getByRole("button", { name: /E2E Free Visitor Pass/i }).first().click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();

    await page.getByLabel("Full name").fill("E2E Guest Visitor");
    await page.getByLabel("Email", { exact: true }).fill(guestEmail);
    const sendCode = page.getByRole("button", { name: "Email me a code" });
    await expect(sendCode).toBeDisabled();
    await page.getByLabel(/I agree to the Terms of Service/).check();
    await sendCode.click();
    await expect(page.getByText(`Enter the code we sent to ${guestEmail}`)).toBeVisible();

    // A wrong code is refused by the server and nothing is reserved.
    await page.getByLabel(/Enter the code we sent/).fill("000000");
    await expect(page.getByRole("alert")).toContainText("isn't right");

    const code = await plantEmailLoginCode(guestEmail);
    await page.getByLabel(/Enter the code we sent/).fill(code);

    // Verifying signs the guest in and carries straight on through the normal reservation and order.
    await expect(page.getByRole("heading", { name: /You're on the list|Ticket confirmed/ })).toBeVisible({ timeout: 20_000 });
    const token = await page.evaluate(() => localStorage.getItem("eventpass_token"));
    expect(token).toBeTruthy();
    const mine = await page.request.get("/api/event-tickets/mine", { headers: { Authorization: `Bearer ${token}` } });
    expect(mine.ok()).toBeTruthy();
    const tickets = (await mine.json()).tickets as Array<{ eventId: string; attendeeEmail: string }>;
    expect(tickets.some((t) => t.eventId === EVENT_ID && t.attendeeEmail === guestEmail)).toBe(true);
  });

});
