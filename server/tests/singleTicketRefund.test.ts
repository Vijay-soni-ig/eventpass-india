import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { buildQrPayload } from "../src/lib/eventTicketIssuance";
import { getTicketInventoryUsage } from "../src/lib/ticketInventory";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    const paymentIds = orders.map((order) => order.paymentId);
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
  } catch (error) {
    console.error("single ticket refund cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const json = (token: string) => ({ Authorization: "Bearer " + token, "Content-Type": "application/json" });

async function setup(label: string) {
  const owner = await bootstrapOrganizer(baseUrl, `single-refund-${label}`, ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const event = await prisma.event.create({
    data: {
      organizerId: owner.organizerId, ownerId: owner.userId, title: `Single refund ${label} ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
      startDate: new Date(), endDate: new Date(Date.now() + 86_400_000),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "CHECK_IN", enabled: true }] },
    },
  });
  eventIds.push(event.id);
  const type = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Delegate", price: 500, currency: "INR", capacity: 10, maxPerOrder: 5, status: "ACTIVE" } });
  const visitor = await signupUser(baseUrl, `single-refund-${label}-${ts}@example.com`, "Refund Visitor", "visitor");
  userIds.push(visitor.userId);

  const buy = async (quantity: number) => {
    const reservation = await prisma.eventTicketReservation.create({
      data: { eventId: event.id, eventTicketTypeId: type.id, userId: visitor.userId, attendeeName: "Refund Visitor", attendeeEmail: `single-refund-${label}-${ts}@example.com`, quantity, unitPrice: 500, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600_000) },
    });
    const orderRes = await fetch(`${baseUrl}/api/event-ticket-orders`, { method: "POST", headers: json(visitor.token), body: JSON.stringify({ reservationId: reservation.id }) });
    const orderBody = await orderRes.json();
    assert.equal(orderRes.status, 201, JSON.stringify(orderBody));
    const paymentId = orderBody.payment.id as string;
    const paid = await fetch(`${baseUrl}/api/payments/${paymentId}/mock-complete`, { method: "POST", headers: json(visitor.token), body: JSON.stringify({ outcome: "success" }) });
    assert.equal(paid.status, 200, await paid.text());
    const tickets = await prisma.eventTicket.findMany({ where: { eventTicketOrder: { paymentId } }, orderBy: { id: "asc" } });
    assert.equal(tickets.length, quantity);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    return { paymentId, tickets, amount: Number(payment.amount) };
  };

  const refund = (paymentId: string, body: Record<string, unknown>) =>
    fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refund`, { method: "POST", headers: json(owner.token), body: JSON.stringify({ reason: "CUSTOMER_REQUEST", idempotencyKey: `k-${Math.random()}`, ...body }) });
  const complete = (paymentId: string, refundId: string) =>
    fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refunds/${refundId}/mock-complete`, { method: "POST", headers: json(owner.token), body: JSON.stringify({ outcome: "success" }) });
  const checkIn = (ticket: { id: string; ticketCode: string }) =>
    fetch(`${baseUrl}/api/event-ticket-check-ins`, { method: "POST", headers: json(owner.token), body: JSON.stringify({ qrPayload: buildQrPayload(ticket.id, ticket.ticketCode), eventId: event.id }) });

  return { owner, eventId: event.id, typeId: type.id, buy, refund, complete, checkIn };
}

test("one ticket of an order is refunded on its own; the others still get in and its place is free again", async () => {
  const s = await setup("one");
  const order = await s.buy(3);
  const [first, second, third] = order.tickets;
  const share = Math.round((order.amount / 3) * 100) / 100;
  const soldBefore = (await getTicketInventoryUsage(prisma, { eventTicketTypeId: s.typeId })).paidOrderQuantity;

  // A wrong amount for one ticket is refused; nothing is created.
  const wrong = await s.refund(order.paymentId, { eventTicketId: first.id, amount: 1 });
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).code, "INVALID_AMOUNT");

  const started = await s.refund(order.paymentId, { eventTicketId: first.id });
  const startedBody = await started.json();
  assert.equal(started.status, 201, JSON.stringify(startedBody));
  assert.equal(Number(startedBody.refund.amount), share, "a ticket is refunded at its share of what was paid");
  assert.equal(startedBody.refund.eventTicketId, first.id);

  // While that refund runs, only that ticket is stopped at the gate.
  assert.equal((await s.checkIn(first)).status, 409, "the ticket being refunded cannot be used");
  assert.equal((await s.checkIn(second)).status, 200, "another ticket of the same order still gets in");
  // A second refund for the same ticket is refused while the first runs.
  assert.equal((await s.refund(order.paymentId, { eventTicketId: first.id })).status, 400);

  const done = await s.complete(order.paymentId, startedBody.refund.id);
  assert.equal(done.status, 200, await done.clone().text());
  const [firstAfter, thirdAfter, orderAfter, paymentAfter] = await Promise.all([
    prisma.eventTicket.findUniqueOrThrow({ where: { id: first.id } }),
    prisma.eventTicket.findUniqueOrThrow({ where: { id: third.id } }),
    prisma.eventTicketOrder.findFirstOrThrow({ where: { paymentId: order.paymentId } }),
    prisma.payment.findUniqueOrThrow({ where: { id: order.paymentId } }),
  ]);
  assert.equal(firstAfter.status, "REFUNDED");
  assert.equal(thirdAfter.status, "ACTIVE");
  assert.equal(orderAfter.status, "PAID", "the order stays paid while it still has tickets");
  assert.equal(paymentAfter.status, "partially_refunded");
  assert.equal(Number(paymentAfter.refundedAmount), share);
  const soldAfter = (await getTicketInventoryUsage(prisma, { eventTicketTypeId: s.typeId })).paidOrderQuantity;
  assert.equal(soldAfter, soldBefore - 1, "the refunded ticket's place can be sold again");

  // The remaining ticket still gets in on a partially refunded payment.
  assert.equal((await s.checkIn(third)).status, 200);
  // Used and refunded tickets are not refunded again.
  assert.equal((await s.refund(order.paymentId, { eventTicketId: second.id })).status, 400);
  assert.equal((await s.refund(order.paymentId, { eventTicketId: first.id })).status, 400);
  // A ticket from another order cannot be refunded through this payment.
  const otherOrder = await s.buy(1);
  assert.equal((await s.refund(order.paymentId, { eventTicketId: otherOrder.tickets[0].id })).status, 400);
});

test("after one ticket went back, refunding the whole order returns the rest and ends the order", async () => {
  const s = await setup("rest");
  const order = await s.buy(2);
  const [first, second] = order.tickets;

  const one = await s.refund(order.paymentId, { eventTicketId: first.id });
  const oneBody = await one.json();
  assert.equal(one.status, 201, JSON.stringify(oneBody));
  assert.equal((await s.complete(order.paymentId, oneBody.refund.id)).status, 200);

  const rest = await s.refund(order.paymentId, {});
  const restBody = await rest.json();
  assert.equal(rest.status, 201, JSON.stringify(restBody));
  assert.equal(Math.round((Number(oneBody.refund.amount) + Number(restBody.refund.amount)) * 100) / 100, order.amount, "both refunds add up to what was paid");
  assert.equal((await s.complete(order.paymentId, restBody.refund.id)).status, 200);

  const [orderAfter, paymentAfter, secondAfter] = await Promise.all([
    prisma.eventTicketOrder.findFirstOrThrow({ where: { paymentId: order.paymentId } }),
    prisma.payment.findUniqueOrThrow({ where: { id: order.paymentId } }),
    prisma.eventTicket.findUniqueOrThrow({ where: { id: second.id } }),
  ]);
  assert.equal(paymentAfter.status, "refunded");
  assert.equal(orderAfter.status, "REFUNDED");
  assert.equal(secondAfter.status, "REFUNDED");
});

test("the last ticket left takes whatever is left, so nothing is stranded by rounding", async () => {
  const s = await setup("last");
  const order = await s.buy(3);
  let refunded = 0;
  for (const ticket of order.tickets) {
    const res = await s.refund(order.paymentId, { eventTicketId: ticket.id });
    const body = await res.json();
    assert.equal(res.status, 201, JSON.stringify(body));
    refunded += Number(body.refund.amount);
    assert.equal((await s.complete(order.paymentId, body.refund.id)).status, 200);
  }
  assert.equal(Math.round(refunded * 100) / 100, order.amount);
  const [paymentAfter, orderAfter] = await Promise.all([
    prisma.payment.findUniqueOrThrow({ where: { id: order.paymentId } }),
    prisma.eventTicketOrder.findFirstOrThrow({ where: { paymentId: order.paymentId } }),
  ]);
  assert.equal(paymentAfter.status, "refunded");
  assert.equal(orderAfter.status, "REFUNDED", "an order with no tickets left is refunded");
});
