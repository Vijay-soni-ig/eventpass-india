import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// POST /api/event-ticket-orders/checkout: several ticket types of one event,
// held together and paid by one payment. All or nothing.

let baseUrl: string;
let stop: () => Promise<void>;

const ts = Date.now();
const password = "TestPassword123!";
const eventIds: string[] = [];
const userIds: string[] = [];
let eventId: string;
let otherEventId: string;
let adultId: string;
let studentId: string;
let freeId: string;
let otherEventTypeId: string;
let visitorAToken: string;
let visitorBToken: string;

async function signup(email: string, userType: "visitor" | "organizer") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName: "Checkout " + userType, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string };
}

async function createEvent(organizerId: string, ownerId: string, title: string) {
  const event = await prisma.event.create({
    data: {
      organizerId,
      ownerId,
      title,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(Date.now() + 7 * 86_400_000),
      endDate: new Date(Date.now() + 8 * 86_400_000),
      moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
    },
  });
  eventIds.push(event.id);
  return event.id;
}

function checkout(token: string, body: unknown, idempotencyKey: string = crypto.randomUUID()) {
  return fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

const attendee = { attendeeName: "Basket Buyer", attendeeEmail: `basket-buyer-${ts}@example.com` };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await signup(`checkout-organizer-${ts}@example.com`, "organizer");
  const { organizerId } = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  visitorAToken = (await signup(`checkout-visitor-a-${ts}@example.com`, "visitor")).token;
  visitorBToken = (await signup(`checkout-visitor-b-${ts}@example.com`, "visitor")).token;

  eventId = await createEvent(organizerId, organizer.id, "Basket Checkout Summit");
  otherEventId = await createEvent(organizerId, organizer.id, "Another Summit");
  const create = (data: { eventId: string; name: string; price: number; capacity: number }) =>
    prisma.eventTicketType.create({ data: { ...data, currency: "INR", maxPerOrder: 5, status: "ACTIVE" } }).then((type) => type.id);
  adultId = await create({ eventId, name: "Adult", price: 500, capacity: 10 });
  studentId = await create({ eventId, name: "Student", price: 200, capacity: 3 });
  freeId = await create({ eventId, name: "Community pass", price: 0, capacity: 10 });
  otherEventTypeId = await create({ eventId: otherEventId, name: "Other", price: 100, capacity: 10 });
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: orders.map((order) => order.paymentId) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("a basket of two ticket types becomes one order, one payment and tickets of each type", async () => {
  const response = await checkout(visitorAToken, { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 2 }, { eventTicketTypeId: studentId, quantity: 1 }] });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(body.order.quantity, 3);
  assert.equal(body.order.unitPrice, null, "a mixed order has no single unit price");
  assert.equal(Number(body.order.subtotal), 1200);
  assert.ok(body.checkout?.providerOrderId, "a paid basket opens one gateway checkout");
  assert.equal(body.order.reservations.length, 2);
  const holds = await prisma.eventTicketReservation.findMany({ where: { orderId: body.order.id } });
  assert.equal(holds.length, 2);
  assert.equal(new Set(holds.map((hold) => hold.expiresAt.toISOString())).size, 1, "every hold of the order shares one timer");

  const paid = await fetch(`${baseUrl}/api/payments/${body.payment.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${visitorAToken}` },
    body: JSON.stringify({ outcome: "success" }),
  });
  assert.equal(paid.status, 200, JSON.stringify(await paid.json()));
  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: body.order.id }, include: { tickets: true } });
  assert.equal(order.status, "PAID");
  assert.equal(order.tickets.filter((ticket) => ticket.eventTicketTypeId === adultId).length, 2);
  assert.equal(order.tickets.filter((ticket) => ticket.eventTicketTypeId === studentId).length, 1);
});

test("repeating a checkout with the same key returns the same order; a different basket with that key is refused", async () => {
  const key = crypto.randomUUID();
  const basket = { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 1 }] };
  const first = await checkout(visitorAToken, basket, key);
  const firstBody = await first.json();
  assert.equal(first.status, 201, JSON.stringify(firstBody));

  const again = await checkout(visitorAToken, basket, key);
  const againBody = await again.json();
  assert.equal(again.status, 200, JSON.stringify(againBody));
  assert.equal(againBody.replayed, true);
  assert.equal(againBody.order.id, firstBody.order.id);

  const different = await checkout(visitorAToken, { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 2 }] }, key);
  assert.equal(different.status, 409);
});

test("when one type is short, nothing is held and the answer names that type", async () => {
  const heldBefore = await prisma.eventTicketReservation.count({ where: { eventId, status: "ACTIVE" } });
  // Student has 3 in stock and the first test bought 1.
  const response = await checkout(visitorBToken, { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 1 }, { eventTicketTypeId: studentId, quantity: 3 }] });
  const body = await response.json();
  assert.equal(response.status, 409, JSON.stringify(body));
  assert.equal(body.error.code, "SOLD_OUT");
  assert.equal(body.error.eventTicketTypeId, studentId);
  assert.equal(body.error.remaining, 2);
  assert.equal(body.error.message, "Only 2 Student tickets left");
  assert.equal(await prisma.eventTicketReservation.count({ where: { eventId, status: "ACTIVE" } }), heldBefore, "the Adult line was not held either");
});

test("two baskets racing for the last tickets of a type: exactly one gets them", async () => {
  // 2 Student tickets are left. Each basket wants both of them.
  const basket = { ...attendee, lines: [{ eventTicketTypeId: studentId, quantity: 2 }, { eventTicketTypeId: adultId, quantity: 1 }] };
  const [a, b] = await Promise.all([checkout(visitorAToken, basket), checkout(visitorBToken, basket)]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  const studentHeld = await prisma.eventTicketReservation.aggregate({ where: { eventTicketTypeId: studentId, status: "ACTIVE" }, _sum: { quantity: true } });
  assert.equal(studentHeld._sum.quantity, 2);
});

test("a free basket is confirmed at once and its tickets are issued", async () => {
  const response = await checkout(visitorBToken, { ...attendee, lines: [{ eventTicketTypeId: freeId, quantity: 2 }] });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(body.order.status, "PAID");
  assert.equal(body.checkout, null);
  assert.equal(await prisma.eventTicket.count({ where: { eventTicketOrderId: body.order.id } }), 2);
  // No gateway was involved: the payment is recorded as free, not under the configured gateway.
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: body.order.paymentId } });
  assert.equal(payment.provider, "free");
  assert.equal(payment.paymentAccountId, null);
});

test("a basket must name each type once, from one event, within the limits", async () => {
  const duplicate = await checkout(visitorAToken, { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 1 }, { eventTicketTypeId: adultId, quantity: 1 }] });
  assert.equal(duplicate.status, 400);
  const mixedEvents = await checkout(visitorAToken, { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 1 }, { eventTicketTypeId: otherEventTypeId, quantity: 1 }] });
  assert.equal(mixedEvents.status, 400);
  const overPerOrder = await checkout(visitorAToken, { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 6 }] });
  assert.equal(overPerOrder.status, 409);
  const empty = await checkout(visitorAToken, { ...attendee, lines: [] });
  assert.equal(empty.status, 400);
});

test("a buyer's order responses do not carry the organizer's share or the raw gateway response", async () => {
  const hidden = ["metadata", "organizerAmount", "platformRevenueAmount", "paymentAccountId", "pricingVersionId"];
  const assertBuyerPayment = (payment: Record<string, unknown> | null | undefined, where: string) => {
    assert.ok(payment, `${where}: payment is present`);
    for (const field of hidden) assert.equal(field in payment, false, `${where}: payment.${field} must not be returned`);
    assert.ok("amount" in payment && "status" in payment, `${where}: the buyer still sees amount and status`);
  };
  const key = crypto.randomUUID();
  const basket = { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 1 }] };
  const created = await checkout(visitorBToken, basket, key);
  const createdBody = await created.json();
  assert.equal(created.status, 201, JSON.stringify(createdBody));
  assertBuyerPayment(createdBody.payment, "checkout");
  assertBuyerPayment(createdBody.order.payment, "checkout order");

  const replay = await checkout(visitorBToken, basket, key);
  const replayBody = await replay.json();
  assert.equal(replay.status, 200, JSON.stringify(replayBody));
  assertBuyerPayment(replayBody.payment, "replay");
  assertBuyerPayment(replayBody.order.payment, "replay order");

  const free = await checkout(visitorBToken, { ...attendee, lines: [{ eventTicketTypeId: freeId, quantity: 1 }] });
  const freeBody = await free.json();
  assert.equal(free.status, 201, JSON.stringify(freeBody));
  assertBuyerPayment(freeBody.payment, "free checkout");

  const mine = await fetch(`${baseUrl}/api/event-ticket-orders/mine`, { headers: { Authorization: `Bearer ${visitorBToken}` } });
  const mineBody = await mine.json() as { orders: Array<{ id: string; payment: Record<string, unknown> | null }> };
  assert.equal(mine.status, 200);
  const listed = mineBody.orders.find((order) => order.id === createdBody.order.id);
  assertBuyerPayment(listed?.payment, "my orders");
});
