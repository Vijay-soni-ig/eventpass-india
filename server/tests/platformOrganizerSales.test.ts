import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";
import { createLegacyTicketBooking } from "./helpers/legacyTicketBooking";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";

// Platform admins saw only older exhibition ticket bookings: sales through the Event checkout (how visitors buy now)
// were missing from an organizer's ticket revenue, tickets sold and visitors.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const cleanup: { tickets: string[]; orders: string[]; reservations: string[]; payments: string[] } = { tickets: [], orders: [], reservations: [], payments: [] };
const convertedOrderIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(convertedOrderIds);
    await prisma.eventTicket.deleteMany({ where: { id: { in: cleanup.tickets } } });
    await prisma.eventTicketReservation.deleteMany({ where: { id: { in: cleanup.reservations } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: cleanup.orders } } });
    await prisma.payment.deleteMany({ where: { id: { in: cleanup.payments } } });
    await cleanupOrganizers(organizerIds);
    await cleanupOrphanFreePayments();
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function login(email: string) {
  const r = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "DevPassword123!" }),
  }).then((res) => res.json());
  assert.ok(r.token, `login must succeed for ${email}`);
  return r.token as string;
}

test("platform organizer figures include Event checkout sales, net of refunds", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "platform-sales", ts);
  organizerIds.push(owner.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } });
  const eventId = exhibition.eventId!;
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  await prisma.ticketType.update({ where: { id: legacyType.id }, data: { price: 100 } });

  // One older booking: 1 ticket, ₹100 paid.
  const older = await createLegacyTicketBooking({
    buyerUserId: owner.userId,
    exhibitionId: owner.firstExhibitionId,
    ticketTypeId: legacyType.id,
    attendeeName: "Older booking",
    attendeeEmail: `older-${ts}@example.com`,
  });
  // A paid booking (the fixture leaves a priced one awaiting payment).
  await prisma.ticketBooking.update({ where: { id: older.booking.id }, data: { paymentStatus: "paid", amountPaid: 100 } });
  await prisma.payment.update({ where: { id: older.booking.paymentId! }, data: { status: "paid" } });
  // Converted the way every older booking is: an Event ticket order on the exhibition's event.
  const conversion = await convertLegacyTicketBookings({ bookingId: older.booking.id });
  assert.equal(conversion.converted, 1, JSON.stringify(conversion.skipped));
  const olderOrder = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { legacyTicketBookingId: older.booking.id } });
  convertedOrderIds.push(olderOrder.id);
  assert.equal(olderOrder.status, "PAID");

  // One Event checkout order: 2 tickets for ₹500, one refunded singly for ₹200.
  const eventType = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: legacyType.id } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 500, baseAmount: 500, organizerAmount: 500, refundedAmount: 200, currency: "INR", provider: "test", status: "partially_refunded", pricingVersionId: pricingVersion.id },
  });
  cleanup.payments.push(payment.id);
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: eventType.id, userId: owner.userId, attendeeName: "Checkout", attendeeEmail: `checkout-${ts}@example.com`, quantity: 2, unitPrice: 250, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  cleanup.reservations.push(reservation.id);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId: owner.userId, paymentId: payment.id, quantity: 2, unitPrice: 250, subtotal: 500, totalAmount: 500, currency: "INR", status: "PAID" },
  });
  cleanup.orders.push(order.id);
  for (const status of ["ACTIVE", "REFUNDED"] as const) {
    const ticket = await prisma.eventTicket.create({
      data: {
        eventId, eventTicketOrderId: order.id, eventTicketTypeId: eventType.id, userId: owner.userId,
        attendeeName: "Checkout", attendeeEmail: `checkout-${ts}@example.com`,
        ticketCode: `PS${ts}${status}`.slice(0, 30), qrTokenHash: crypto.randomUUID(), status,
      },
    });
    cleanup.tickets.push(ticket.id);
  }

  const adminToken = await login("platform.admin@eventpass.test");
  const get = async (path: string) => {
    const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body;
  };

  const organizer = await prisma.organizer.findUniqueOrThrow({ where: { id: owner.organizerId } });
  const list = await get(`/api/platform/organizers?search=${encodeURIComponent(organizer.name)}`);
  const row = list.organizers.find((o: { id: string }) => o.id === owner.organizerId);
  assert.ok(row, "the organizer is listed");
  assert.equal(row.ticketRevenue, 400, "₹100 older booking + ₹500 order − ₹200 refunded");
  assert.equal(row.visitorsCount, 1, "the same buyer in both checkouts counts once");
  assert.ok(row._count.exhibitions >= 1, "events are counted");

  const usage = await get(`/api/platform/organizers/${owner.organizerId}/usage`);
  assert.equal(usage.ticketRevenue, 400);
  assert.equal(usage.ticketBookingsCount, 2, "1 older ticket + 1 checkout ticket still valid (the refunded one is not sold)");
});
