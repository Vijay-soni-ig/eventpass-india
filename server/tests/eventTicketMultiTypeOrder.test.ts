import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { applyPaymentOutcome } from "../src/lib/paymentService";
import { getTicketInventoryUsage } from "../src/lib/ticketInventory";
import { issueEventTicketsForPaidOrder } from "../src/lib/eventTicketIssuance";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";

// One order can cover one reservation per ticket type, all paid by one payment.
// Payment confirmation, ticket issuance and stock counting must treat it as one
// all-or-nothing purchase while still counting stock per ticket type.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
let eventId: string | undefined;
let visitorUserId: string | undefined;
let ticketTypeA: string;
let ticketTypeB: string;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "multi-type-order-" + ts, ts);
  organizerIds.push(organizer.organizerId);
  await setSubscription(organizer.organizerId, "enterprise", "active");
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: organizer.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId);
  eventId = exhibition.eventId;
  const visitor = await signupUser(baseUrl, "multi-type-visitor-" + ts + "@example.com", "Multi Type Visitor", "visitor");
  visitorUserId = visitor.userId;
  ticketTypeA = (await prisma.eventTicketType.create({ data: { eventId, name: "Adult", price: 500, currency: "INR", capacity: 10, maxPerOrder: 5, status: "ACTIVE" } })).id;
  ticketTypeB = (await prisma.eventTicketType.create({ data: { eventId, name: "Student", price: 200, currency: "INR", capacity: 10, maxPerOrder: 5, status: "ACTIVE" } })).id;
});

after(async () => {
  if (eventId) {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId } });
    if (orders.length) await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
    if (orders.length) await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId } });
  }
  await cleanupOrganizers(organizerIds);
  if (eventId) await prisma.event.deleteMany({ where: { id: eventId } });
  if (visitorUserId) await prisma.user.deleteMany({ where: { id: visitorUserId } });
  await stop();
  await prisma.$disconnect();
});

async function createMixedOrder(expiresAt: { a: Date; b: Date }) {
  assert.ok(eventId && visitorUserId);
  const reservationBase = {
    eventId,
    userId: visitorUserId,
    attendeeName: "Multi Type Visitor",
    attendeeEmail: "multi-type-visitor-" + ts + "@example.com",
    currency: "INR",
    status: "ACTIVE" as const,
  };
  const adult = await prisma.eventTicketReservation.create({ data: { ...reservationBase, eventTicketTypeId: ticketTypeA, quantity: 2, unitPrice: 500, expiresAt: expiresAt.a } });
  const student = await prisma.eventTicketReservation.create({ data: { ...reservationBase, eventTicketTypeId: ticketTypeB, quantity: 1, unitPrice: 200, expiresAt: expiresAt.b } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 1200, baseAmount: 1200, organizerAmount: 1200, currency: "INR", provider: "test", status: "created", pricingVersionId: pricingVersion.id },
  });
  const order = await prisma.eventTicketOrder.create({
    data: {
      eventId,
      userId: visitorUserId,
      paymentId: payment.id,
      quantity: 3,
      unitPrice: null,
      subtotal: 1200,
      totalAmount: 1200,
      currency: "INR",
      status: "PAYMENT_PENDING",
      reservations: { connect: [{ id: adult.id }, { id: student.id }] },
    },
  });
  return { order, payment, adult, student };
}

test("a paid order covering two ticket types converts both holds and issues tickets of each type", async () => {
  const later = new Date(Date.now() + 10 * 60_000);
  const { order, payment, adult, student } = await createMixedOrder({ a: later, b: later });

  const before = await getTicketInventoryUsage(prisma, { eventTicketTypeId: ticketTypeA });
  assert.equal(before.activeReservationQuantity, 2, "an unpaid hold consumes stock of its own type");

  const result = await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: "pay_multi_" + ts });
  assert.equal(result.applied, true);
  assert.notEqual((result as { requiresRefund?: boolean }).requiresRefund, true);

  const paidOrder = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(paidOrder.status, "PAID");
  const holds = await prisma.eventTicketReservation.findMany({ where: { id: { in: [adult.id, student.id] } } });
  assert.deepEqual(holds.map((hold) => hold.status), ["CONVERTED", "CONVERTED"]);

  const tickets = await prisma.eventTicket.findMany({ where: { eventTicketOrderId: order.id } });
  assert.equal(tickets.filter((ticket) => ticket.eventTicketTypeId === ticketTypeA).length, 2);
  assert.equal(tickets.filter((ticket) => ticket.eventTicketTypeId === ticketTypeB).length, 1);

  // Stock is counted per type from the paid order's reservations, never from the order's total of 3.
  const adultUsage = await getTicketInventoryUsage(prisma, { eventTicketTypeId: ticketTypeA });
  const studentUsage = await getTicketInventoryUsage(prisma, { eventTicketTypeId: ticketTypeB });
  assert.deepEqual([adultUsage.paidOrderQuantity, adultUsage.activeReservationQuantity], [2, 0]);
  assert.deepEqual([studentUsage.paidOrderQuantity, studentUsage.activeReservationQuantity], [1, 0]);

  // Issuing again (a webhook retry) creates nothing new.
  await prisma.$transaction((tx) => issueEventTicketsForPaidOrder(tx, order.id));
  assert.equal(await prisma.eventTicket.count({ where: { eventTicketOrderId: order.id } }), 3);
});

test("if one of the order's holds expired, the payment is refunded and no ticket of any type is issued", async () => {
  const later = new Date(Date.now() + 10 * 60_000);
  const earlier = new Date(Date.now() - 60_000);
  const { order, payment } = await createMixedOrder({ a: later, b: earlier });

  const result = await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: "pay_multi_expired_" + ts });
  assert.equal((result as { requiresRefund?: boolean }).requiresRefund, true);

  const failedOrder = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(failedOrder.status, "FAILED");
  assert.equal(await prisma.eventTicket.count({ where: { eventTicketOrderId: order.id } }), 0);
});
