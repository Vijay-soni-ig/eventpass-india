import { test, expect, type Page } from "@playwright/test";
import { signInAsVisitor } from "./helpers/visitorSession";

const linkedTicketResponse = (enabled: boolean) => ({
  event: {
    id: "linked-event",
    title: "Linked Exhibition Showcase",
    startDate: "2027-06-01T00:00:00.000Z",
    endDate: "2027-06-03T00:00:00.000Z",
    timezone: "Asia/Kolkata",
    venue: "ExhibitTix Convention Centre",
    city: "Ahmedabad",
    coverImageUrl: null,
  },
  ticketTypes: [{
    id: "legacy-ticket",
    eventTicketTypeId: "canonical-event-ticket",
    name: "Visitor Pass",
    description: null,
    price: 250,
    currency: "INR",
    capacity: 10,
    maxPerOrder: 5,
    maxPerAttendee: null,
    remaining: 10,
    soldOut: false,
  }],
  legacyExhibitionId: "legacy-exhibition",
  linkedEventCheckoutEnabled: enabled,
});

async function mockLinkedTicketCatalog(page: Page, enabled: boolean) {
  await page.route("**/api/public/events/linked-event/tickets", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(linkedTicketResponse(enabled)),
    }),
  );
  await page.route("**/api/pricing/quote**", (route) => {
    const baseAmount = Number(new URL(route.request().url()).searchParams.get("baseAmount") ?? 0);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ breakdown: {
        baseAmount,
        platformFeeAmount: baseAmount > 0 ? 25 : 0,
        gatewayFeeAmount: 0,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: baseAmount > 0 ? baseAmount + 25 : 0,
        organizerAmount: baseAmount,
        platformRevenueAmount: baseAmount > 0 ? 25 : 0,
        pricingVersionId: "pricing-version-test",
        feePaidBy: "attendee",
      } }),
    });
  });
}


async function mockLinkedExhibition(page: Page, enabled: boolean) {
  await page.route("**/api/public/exhibitions/legacy-exhibition", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        exhibition: {
          id: "legacy-exhibition",
          eventId: "linked-event",
          linkedEventCheckoutEnabled: enabled,
          name: "Linked Exhibition Showcase",
          startDate: "2027-06-01T00:00:00.000Z",
          endDate: "2027-06-03T00:00:00.000Z",
          venue: "ExhibitTix Convention Centre",
          city: "Ahmedabad",
          ticketTypes: [{
            id: "legacy-ticket",
            eventTicketTypeId: "canonical-event-ticket",
            name: "Visitor Pass",
            description: null,
            price: 250,
            quantity: 10,
            remaining: 10,
          }],
        },
      }),
    }),
  );
}

test("enabled linked Exhibition checkout stays on Event reservations and requires a visit date", async ({ page }) => {
  await mockLinkedTicketCatalog(page, true);
  await signInAsVisitor(page, "linked");
  await page.goto("/event/linked-event/tickets?ticket=legacy-ticket");

  await expect(page.getByText("Linked Exhibition Showcase")).toBeVisible();
  // The order total in the summary; the phone-only total line above Continue repeats it.
  await expect(page.locator("aside").getByText("₹275")).toBeVisible();
  const visitDate = page.getByRole("radio", { name: "Tue, 1 Jun" });
  await expect(page.getByRole("group", { name: "Which day will you visit?" })).toBeVisible();
  const continueButton = page.getByRole("button", { name: "Continue", exact: true });
  await expect(continueButton).toBeDisabled();

  await visitDate.check({ force: true });
  await expect(continueButton).toBeEnabled();
  await continueButton.click();

  // The signed-in visitor goes on to their details, still on the one Event checkout.
  await expect(page.getByRole("heading", { name: "Your details", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/event\/linked-event\/tickets/);
  await expect(page).not.toHaveURL(/\/book\/legacy-exhibition/);
});

test("a sold-out preselected Exhibition ticket is not silently replaced", async ({ page }) => {
  await mockLinkedTicketCatalog(page, true);
  const response = linkedTicketResponse(true);
  response.ticketTypes = [
    { ...response.ticketTypes[0], soldOut: true, remaining: 0 },
    { ...response.ticketTypes[0], id: "alternate-legacy-ticket", eventTicketTypeId: "alternate-event-ticket", name: "Alternate Pass" },
  ];
  await page.route("**/api/public/events/linked-event/tickets", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) }),
  );
  await signInAsVisitor(page, "linked");
  await page.goto("/event/linked-event/tickets?ticket=legacy-ticket");

  const continueButton = page.getByRole("button", { name: "Continue", exact: true });
  await expect(continueButton).toBeDisabled();
  await page.getByRole("button", { name: /Alternate Pass/ }).click();
  await expect(continueButton).toBeDisabled();
  await page.getByRole("radio", { name: "Tue, 1 Jun" }).check({ force: true });
  await expect(continueButton).toBeEnabled();
});

test("when the tickets are not linked to the event catalog, checkout says so instead of opening a second booking screen", async ({ page }) => {
  await mockLinkedTicketCatalog(page, false);
  await signInAsVisitor(page, "linked");
  await page.goto("/event/linked-event/tickets?ticket=legacy-ticket");

  await expect(page.getByText("Linked Exhibition Showcase")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Online ticket booking is not available");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await expect(page).toHaveURL(/\/event\/linked-event\/tickets/);
});


test("old /book/ links redirect to the one Event ticket checkout", async ({ page }) => {
  await mockLinkedTicketCatalog(page, true);
  await mockLinkedExhibition(page, true);
  const registrationId = "00000000-0000-4000-8000-000000000123";
  await signInAsVisitor(page, "legacy-link");
  await page.goto(
    `/book/legacy-exhibition?ticket=legacy-ticket&quantity=3&remaining=8&visitDate=2027-06-02&registration=${registrationId}`,
  );

  await expect.poll(() => new URL(page.url()).pathname).toBe("/event/linked-event/tickets");
  const redirected = new URL(page.url());
  expect(redirected.searchParams.get("ticket")).toBe("legacy-ticket");
  expect(redirected.searchParams.get("quantity")).toBe("3");
  expect(redirected.searchParams.get("visitDate")).toBe("2027-06-02");
  expect(redirected.searchParams.get("registration")).toBe(registrationId);
  expect(redirected.searchParams.has("remaining")).toBe(false);

  await expect(page.getByText("Linked Exhibition Showcase")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Wed, 2 Jun" })).toBeChecked();
});
