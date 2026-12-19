import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";
import { createLegacyTicketBooking } from "./helpers/legacyTicketBooking";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";

// The platform's Exhibitions pages read only older ticket bookings: Event checkout sales (how visitors buy now) were
// missing from tickets sold, revenue and the visitor list, and an admin's ticket-type edit never reached the checkout.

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

test("platform exhibition pages count Event checkout sales and an admin edit reaches the checkout", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "platform-exh-sales", ts);
  organizerIds.push(owner.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true, name: true } });
  const eventId = exhibition.eventId!;
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  await prisma.ticketType.update({ where: { id: legacyType.id }, data: { price: 100 } });

  // One paid older booking: 1 ticket, ₹100.
  const older = await createLegacyTicketBooking({
    buyerUserId: owner.userId,
    exhibitionId: owner.firstExhibitionId,
    ticketTypeId: legacyType.id,
    attendeeName: "Older Visitor",
    attendeeEmail: `older-${ts}@example.com`,
  });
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
    data: { eventId, eventTicketTypeId: eventType.id, userId: owner.userId, attendeeName: "Checkout Visitor", attendeeEmail: `checkout-${ts}@example.com`, quantity: 2, unitPrice: 250, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  cleanup.reservations.push(reservation.id);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId: owner.userId, paymentId: payment.id, quantity: 2, unitPrice: 250, subtotal: 500, totalAmount: 500, currency: "INR", status: "PAID" },
  });
  cleanup.orders.push(order.id);
  for (const status of ["USED", "REFUNDED"] as const) {
    const ticket = await prisma.eventTicket.create({
      data: {
        eventId, eventTicketOrderId: order.id, eventTicketTypeId: eventType.id, userId: owner.userId,
        attendeeName: "Checkout Visitor", attendeeEmail: `checkout-${ts}@example.com`,
        ticketCode: `PX${ts}${status}`.slice(0, 30), qrTokenHash: crypto.randomUUID(), status,
        checkedInAt: status === "USED" ? new Date() : null,
      },
    });
    cleanup.tickets.push(ticket.id);
  }

  const adminToken = await login("platform.admin@eventpass.test");
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const base = `/api/platform/exhibitions/${owner.firstExhibitionId}`;

  const list = await call("GET", `/api/platform/exhibitions?organizerId=${owner.organizerId}`);
  assert.equal(list.status, 200);
  const row = list.body.exhibitions.find((e: { id: string }) => e.id === owner.firstExhibitionId);
  assert.equal(row.ticketsSold, 2, "1 older ticket + 1 checkout ticket still valid");
  assert.equal(row.ticketRevenue, 400, "₹100 + ₹500 − ₹200 refunded");
  assert.equal(row.visitorsCount, 1, "the same buyer in both checkouts counts once");

  const detail = await call("GET", base);
  assert.equal(detail.body.exhibition.ticketsSold, 2);
  assert.equal(detail.body.exhibition.totalRevenue, 400);

  const tickets = await call("GET", `${base}/tickets`);
  const typeRow = tickets.body.tickets.find((t: { id: string }) => t.id === legacyType.id);
  assert.equal(typeRow.sold, 2);
  assert.equal(typeRow.revenue, 400);
  assert.equal(typeRow.checkedIn, 1, "the used checkout ticket");

  const visitors = await call("GET", `${base}/visitors`);
  assert.equal(visitors.status, 200);
  const names = visitors.body.visitors.map((v: { name: string }) => v.name).sort();
  assert.deepEqual(names, ["Checkout Visitor", "Checkout Visitor", "Older Visitor"], "both checkouts, one row per ticket");

  // An admin edit below what is sold is refused; a valid one reaches the Event checkout's copy.
  const tooLow = await call("PATCH", `${base}/tickets/${legacyType.id}`, { quantity: 1 });
  assert.equal(tooLow.status, 400);
  const edited = await call("PATCH", `${base}/tickets/${legacyType.id}`, { price: 150, quantity: 40 });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const mirror = await prisma.eventTicketType.findUniqueOrThrow({ where: { id: eventType.id } });
  assert.equal(Number(mirror.price), 150, "the checkout sells the new price");
  assert.equal(mirror.capacity, 40, "and the new quantity");
});
