import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { getPlatformDashboard } from "../src/lib/analyticsService";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";

// The platform dashboard's Visitors KPI and the visitor columns of its top tables counted buyers from the older
// ticket bookings only, whatever their payment status. Buyers from the Event checkout were missing, and unpaid
// bookings were counted.

let stop: () => Promise<void>;
let baseUrl: string;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { userId: { in: userIds } }, select: { id: true } });
    await deleteExhibitionTicketOrders(orders.map((o) => o.id));
    await cleanupOrganizers(organizerIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("dashboard visitors count buyers from both checkouts, paid only, in the period", async () => {
  const org = await bootstrapOrganizer(baseUrl, "dash-visitors", ts);
  organizerIds.push(org.organizerId);
  const event = await prisma.event.findFirstOrThrow({ where: { exhibition: { id: org.firstExhibitionId } }, select: { id: true } });
  const ticketType = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Dash", capacity: 100, maxPerOrder: 10, price: 100, status: "ACTIVE" } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });

  const make = async (label: string) => {
    const user = await prisma.user.create({ data: { email: `dash-${label}-${ts}@example.com`, passwordHash: "unused", fullName: `Dash ${label}`, userType: "visitor" } });
    userIds.push(user.id);
    return user;
  };
  const when = new Date("2003-06-15T10:00:00Z");
  const range = { from: new Date("2003-06-01T00:00:00Z"), to: new Date("2003-06-30T23:59:59Z"), granularity: "day" as const };

  const legacyPaid = await make("legacy-paid");
  const legacyUnpaid = await make("legacy-unpaid");
  const checkoutPaid = await make("checkout-paid");
  const both = await make("both");
  const checkoutPending = await make("checkout-pending");
  // Older bookings, converted into Event ticket orders the way every older booking is.
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: org.firstExhibitionId }, select: { id: true } });
  for (const [user, paymentStatus] of [[legacyPaid, "paid"], [legacyUnpaid, "pending"], [both, "paid"]] as const) {
    await prisma.ticketBooking.create({ data: { exhibitionId: org.firstExhibitionId, ticketTypeId: legacyType.id, buyerUserId: user.id, attendeeEmail: user.email, paymentStatus, createdAt: when } });
  }
  const conversion = await convertLegacyTicketBookings({ exhibitionId: org.firstExhibitionId });
  assert.equal(conversion.converted, 3, JSON.stringify(conversion.skipped));
  for (const [user, status] of [[checkoutPaid, "PAID"], [both, "PAID"], [checkoutPending, "PAYMENT_PENDING"]] as const) {
    const payment = await prisma.payment.create({ data: { amount: 100, baseAmount: 100, organizerAmount: 100, currency: "INR", provider: "mock", status: status === "PAID" ? "paid" : "pending", pricingVersion: { connect: { id: pricingVersion.id } }, createdAt: when } });
    await prisma.eventTicketOrder.create({ data: { eventId: event.id, userId: user.id, paymentId: payment.id, quantity: 1, subtotal: 100, totalAmount: 100, currency: "INR", status, createdAt: when } });
  }
  void ticketType;
  void legacyUnpaid;

  const metrics = await getPlatformDashboard({ from: range.from, to: range.to, granularity: range.granularity });
  // legacy-paid, checkout-paid and both (once): not the unpaid booking, not the unpaid order.
  assert.equal(metrics.kpis.visitors.current, 3);

  // The same buyers show on this organizer's row of the top tables when they are ranked (they are by revenue, so
  // only check the numbers where the organizer appears).
  const wide = await getPlatformDashboard({ from: new Date("2003-01-01T00:00:00Z"), to: new Date("2003-12-31T00:00:00Z"), granularity: "month" });
  const row = wide.topOrganizers.find((o) => o.id === org.organizerId);
  if (row) assert.equal(row.visitors, 3);
});
