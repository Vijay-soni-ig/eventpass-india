import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

// An exhibition's event analytics counted only tickets sold through the Event checkout. Bookings sold before it
// (ticket_bookings) were missing from tickets, check-ins, revenue, the sales trend and the sales sources.
// Those bookings are now converted into Event ticket orders; this checks the converted orders are all counted.

let baseUrl: string;
let stop: () => Promise<void>;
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

test("event analytics count the exhibition's converted older bookings in tickets, check-ins, revenue, trend and sources", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "analytics-older", ts);
  organizerIds.push(owner.organizerId);
  const event = await prisma.event.findFirstOrThrow({ where: { exhibition: { id: owner.firstExhibitionId } }, select: { id: true } });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: event.id, moduleType: "ANALYTICS" } },
    update: { enabled: true },
    create: { eventId: event.id, moduleType: "ANALYTICS", enabled: true },
  });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const buyer = await prisma.user.create({ data: { email: `analytics-older-${ts}@example.com`, passwordHash: "unused", fullName: "Older Buyer", userType: "visitor" } });
  userIds.push(buyer.id);
  const payment = (amount: number, refundedAmount: number, status: "paid" | "partially_refunded" | "refunded") =>
    prisma.payment.create({ data: { amount, baseAmount: amount, organizerAmount: amount, refundedAmount, currency: "INR", provider: "mock", status, pricingVersion: { connect: { id: pricingVersion.id } } } });

  const ticketTypeId = (await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId }, select: { id: true } })).id;
  const base = { exhibitionId: owner.firstExhibitionId, ticketTypeId, buyerUserId: buyer.id, attendeeEmail: buyer.email };

  const today = new Date();
  // Three older bookings: paid and checked in (2 tickets), paid and not yet in (1), refunded (1).
  const paidIn = await prisma.ticketBooking.create({ data: { ...base, quantity: 2, unitPrice: 200, amountPaid: 400, paymentStatus: "paid", checkInStatus: true, checkInTime: today, paymentId: (await payment(400, 0, "paid")).id, createdAt: today } });
  await prisma.checkIn.create({ data: { ticketBookingId: paidIn.id } });
  await prisma.ticketBooking.create({ data: { ...base, quantity: 1, unitPrice: 200, amountPaid: 200, paymentStatus: "paid", paymentId: (await payment(200, 0, "paid")).id, createdAt: today } });
  await prisma.ticketBooking.create({ data: { ...base, quantity: 1, unitPrice: 100, amountPaid: 100, paymentStatus: "refunded", paymentId: (await payment(100, 100, "refunded")).id, createdAt: today } });
  // An unpaid booking counts for nothing.
  await prisma.ticketBooking.create({ data: { ...base, quantity: 5, paymentStatus: "pending", createdAt: today } });
  const report = await convertLegacyTicketBookings({ exhibitionId: owner.firstExhibitionId });
  assert.equal(report.converted, 4, JSON.stringify(report.skipped));

  const res = await fetch(`${baseUrl}/api/organizer/event-analytics/${event.id}`, { headers: { Authorization: `Bearer ${owner.token}` } });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));

  assert.deepEqual(
    { total: body.tickets.total, active: body.tickets.active, used: body.tickets.used, refunded: body.tickets.refunded },
    { total: 4, active: 1, used: 2, refunded: 1 },
  );
  assert.equal(body.tickets.checkInRate, 66.67, "2 of the 3 valid tickets arrived");
  // The old booking's single group scan becomes one scan per ticket of the group.
  assert.equal(body.checkIns.total, 2);
  assert.equal(body.orders.paid, 2);
  assert.equal(body.orders.refunded, 1);
  assert.equal(body.orders.grossPaid, 700);
  assert.equal(body.orders.refundedAmount, 100);
  assert.equal(body.orders.netTicketRevenue, 600);
  assert.equal(body.salesTrend.reduce((sum: number, day: { tickets: number }) => sum + day.tickets, 0), 3, "paid bookings in the last 30 days");
  const direct = body.salesBySource.find((row: { source: string | null }) => !row.source);
  assert.equal(direct.orders, 2);
  assert.equal(direct.tickets, 3);
});
