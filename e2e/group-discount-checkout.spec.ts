import { test, expect, type Page } from "@playwright/test";
import { signInAsVisitor } from "./helpers/visitorSession";

// The checkout page shows an event's automatic group discounts and takes the best one off the total.
const EVENT_ID = "group-discount-event";

async function mockCatalog(page: Page) {
  await page.route(`**/api/public/events/${EVENT_ID}/tickets`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        event: { id: EVENT_ID, title: "Group Discount Workshop", startDate: "2027-06-01T00:00:00.000Z", endDate: "2027-06-01T00:00:00.000Z", timezone: "Asia/Kolkata", venue: "Hall 1", city: "Ahmedabad", coverImageUrl: null },
        ticketTypes: [{ id: "adult", name: "Adult", description: null, price: 1000, currency: "INR", capacity: 100, maxPerOrder: 20, maxPerAttendee: null, remaining: 100, soldOut: false }],
        legacyExhibitionId: null,
        linkedEventCheckoutEnabled: false,
        groupDiscounts: [{ minQuantity: 5, percentOff: 10 }, { minQuantity: 10, percentOff: 15 }],
        paymentOptions: { gateway: true, direct: false },
        paidTicketsOnSale: true,
      }),
    }),
  );
  // The display quote: no fees, the page's group discount taken off the base.
  await page.route("**/api/pricing/quote**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const baseAmount = Number(params.get("baseAmount") ?? 0);
    const discountAmount = Number(params.get("discountAmount") ?? 0);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ breakdown: {
        baseAmount, platformFeeAmount: 0, gatewayFeeAmount: 0, taxAmount: 0, discountAmount,
        totalAmount: baseAmount - discountAmount, organizerAmount: baseAmount - discountAmount, platformRevenueAmount: 0,
        pricingVersionId: "pricing-version-test", feePaidBy: "organizer", processingFeePaidBy: "organizer",
      } }),
    });
  });
}

test("the buyer sees how many more tickets earn a group discount, and the best tier comes off the total", async ({ page }) => {
  await mockCatalog(page);
  await signInAsVisitor(page, "group-discount");

  await page.goto(`/event/${EVENT_ID}/tickets?ticket=adult&quantity=3`);
  const hint = page.getByTestId("group-discount-hint");
  await expect(hint).toContainText("Add 2 more tickets to save 10%.");
  await expect(hint).toContainText("5+ tickets 10% off · 10+ tickets 15% off. Not combined with promo codes.");
  await expect(page.locator("aside").getByText("₹3,000", { exact: true }).last()).toBeVisible();

  await page.goto(`/event/${EVENT_ID}/tickets?ticket=adult&quantity=6`);
  await expect(page.getByTestId("group-discount-hint")).toContainText("Add 4 more tickets to save 15%. You already save 10%.");
  const line = page.locator("aside").getByTestId("group-discount-line");
  await expect(line).toContainText("Group discount (10% off 5+ tickets)");
  await expect(line).toContainText("−₹600");
  await expect(page.locator("aside").getByText("₹5,400")).toBeVisible();

  await page.goto(`/event/${EVENT_ID}/tickets?ticket=adult&quantity=12`);
  await expect(page.getByTestId("group-discount-hint")).toContainText("You save 15% for buying 10 or more tickets.");
  await expect(page.locator("aside").getByTestId("group-discount-line")).toContainText("−₹1,800");
  await expect(page.locator("aside").getByText("₹10,200")).toBeVisible();
});
