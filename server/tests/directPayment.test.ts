import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { closeExpiredDirectTicketPayments } from "../src/lib/directPayments";
import { startTestServer } from "./helpers/testServer";

// "Pay the organizer directly": the buyer pays the organizer's UPI, types the
// payment reference, and the organizer confirms before any ticket is issued.

let baseUrl: string;
let stop: () => Promise<void>;

const ts = Date.now();
const password = "TestPassword123!";
const eventIds: string[] = [];
let organizerId: string;
let otherOrganizerId: string;
let organizerToken: string;
let otherOrganizerToken: string;
let visitorToken: string;
let otherVisitorToken: string;
let eventId: string;
let adultId: string;

async function signup(email: string, userType: "visitor" | "organizer") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName: "Direct " + userType, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  return { id: body.user.id as string, token: body.token as string };
}

function call(method: string, path: string, token: string, body?: unknown, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const attendee = { attendeeName: "Direct Buyer", attendeeEmail: `direct-buyer-${ts}@example.com` };

function checkout(token: string, extra: Record<string, unknown> = {}) {
  return call("POST", "/api/event-ticket-orders/checkout", token, { ...attendee, lines: [{ eventTicketTypeId: adultId, quantity: 2 }], ...extra }, { "Idempotency-Key": crypto.randomUUID() });
}

/** A UTR-shaped reference unique to this run. */
let utrCounter = 0;
function newUtr() {
  utrCounter += 1;
  return `${String(ts).slice(-9)}${String(utrCounter).padStart(3, "0")}`;
}

async function directOrder(token = visitorToken) {
  const res = await checkout(token, { paymentMethod: "direct" });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  return body as { order: { id: string }; payment: { id: string }; checkout: { provider: string; amount: number; direct: { upiUri: string; upiId: string } } };
}

async function submitReference(orderId: string, utr: string, token = visitorToken) {
  return call("POST", `/api/event-ticket-orders/${orderId}/direct-payment`, token, { utr });
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await signup(`direct-organizer-${ts}@example.com`, "organizer");
  organizerToken = organizer.token;
  ({ organizerId } = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } }));
  const other = await signup(`direct-other-organizer-${ts}@example.com`, "organizer");
  otherOrganizerToken = other.token;
  ({ organizerId: otherOrganizerId } = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: other.id, role: "owner" }, select: { organizerId: true } }));
  visitorToken = (await signup(`direct-visitor-${ts}@example.com`, "visitor")).token;
  otherVisitorToken = (await signup(`direct-visitor-b-${ts}@example.com`, "visitor")).token;

  const event = await prisma.event.create({
    data: {
      organizerId,
      ownerId: organizer.id,
      title: "Direct UPI Meetup",
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(Date.now() + 7 * 86_400_000),
      endDate: new Date(Date.now() + 8 * 86_400_000),
      // The buyer would pay a gateway fee here; a direct payment must not add one.
      ticketProcessingFeePaidBy: "buyer",
      moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
    },
  });
  eventId = event.id;
  eventIds.push(eventId);
  adultId = (await prisma.eventTicketType.create({ data: { eventId, name: "Adult", price: 500, capacity: 40, currency: "INR", maxPerOrder: 5, status: "ACTIVE" } })).id;
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    const paymentIds = orders.map((order) => order.paymentId);
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.organizerDirectPaymentSettings.deleteMany({ where: { organizerId: { in: [organizerId, otherOrganizerId] } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("direct payment is refused until the organizer turns it on", async () => {
  const res = await checkout(visitorToken, { paymentMethod: "direct" });
  const body = await res.json();
  assert.equal(res.status, 409, JSON.stringify(body));
  assert.equal(body.code, "DIRECT_PAYMENT_NOT_AVAILABLE");
  assert.equal(await prisma.eventTicketReservation.count({ where: { eventId } }), 0, "nothing is held");
});

test("only the organizer's owner can set the UPI details, and the UPI ID is checked", async () => {
  const settings = { enabled: true, upiId: "directmeetup@okhdfcbank", payeeName: "Direct Meetup", instructions: "Bank: HDFC, A/c 1234" };
  const otherOwner = await call("PUT", `/api/organizer/payment-account/${organizerId}/direct`, otherOrganizerToken, settings);
  assert.equal(otherOwner.status, 403, "another organizer cannot change these details");
  const visitor = await call("PUT", `/api/organizer/payment-account/${organizerId}/direct`, visitorToken, settings);
  assert.ok([401, 403].includes(visitor.status));
  const bad = await call("PUT", `/api/organizer/payment-account/${organizerId}/direct`, organizerToken, { ...settings, upiId: "not a upi id" });
  assert.equal(bad.status, 400);

  const saved = await call("PUT", `/api/organizer/payment-account/${organizerId}/direct`, organizerToken, settings);
  const body = await saved.json();
  assert.equal(saved.status, 201, JSON.stringify(body));
  assert.equal(body.direct.upiId, settings.upiId);

  const list = await (await call("GET", "/api/organizer/payment-account", organizerToken)).json();
  const mine = list.organizers.find((row: { organizer: { id: string } }) => row.organizer.id === organizerId);
  assert.equal(mine.direct.enabled, true);

  const publicTickets = await (await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`)).json();
  assert.equal(publicTickets.paymentOptions.direct, true);
});

test("a direct checkout shows the organizer's UPI, adds no processing fee, and cannot be completed through the gateway", async () => {
  const created = await directOrder();
  assert.equal(created.checkout.provider, "organizer_direct");
  assert.equal(created.checkout.amount, 1000, "2 x 500 with no gateway fee added");
  assert.match(created.checkout.direct.upiUri, /^upi:\/\/pay\?pa=directmeetup%40okhdfcbank/);
  assert.match(created.checkout.direct.upiUri, /am=1000\.00/);

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: created.payment.id } });
  assert.equal(payment.provider, "organizer_direct");
  assert.equal(Number(payment.gatewayFeeAmount), 0);
  assert.equal(payment.status, "created");

  const mock = await call("POST", `/api/payments/${created.payment.id}/mock-complete`, visitorToken, { outcome: "success" });
  assert.equal(mock.status, 409, "the buyer can never mark a direct payment paid");
  const verify = await call("POST", `/api/payments/${created.payment.id}/verify`, visitorToken, { providerOrderId: payment.providerOrderId, providerPaymentId: "pay_x", signature: "x" });
  assert.equal(verify.status, 409);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: created.payment.id } })).status, "created");
});

test("the buyer's reference keeps the hold for the organizer; a reference works for one order only", async () => {
  const created = await directOrder();
  const utr = newUtr();

  const stranger = await submitReference(created.order.id, utr, otherVisitorToken);
  assert.equal(stranger.status, 404, "another visitor cannot touch this order");
  const malformed = await submitReference(created.order.id, "12");
  assert.equal(malformed.status, 400);

  const sent = await submitReference(created.order.id, utr);
  const body = await sent.json();
  assert.equal(sent.status, 200, JSON.stringify(body));
  assert.equal(body.payment.status, "pending");
  const holds = await prisma.eventTicketReservation.findMany({ where: { orderId: created.order.id } });
  assert.ok(holds.every((hold) => hold.status === "ACTIVE" && hold.expiresAt.getTime() > Date.now() + 47 * 3_600_000), "holds last about 48 hours");

  const retry = await submitReference(created.order.id, utr);
  assert.equal(retry.status, 200, "the same reference again is a harmless retry");

  const second = await directOrder();
  const reused = await submitReference(second.order.id, utr);
  const reusedBody = await reused.json();
  assert.equal(reused.status, 409, JSON.stringify(reusedBody));
  assert.equal(reusedBody.code, "DIRECT_REFERENCE_USED");
});

test("the organizer sees the order, confirms it once, and tickets are issued; another organizer cannot", async () => {
  const created = await directOrder();
  await submitReference(created.order.id, newUtr());

  const awaiting = await (await call("GET", "/api/organizer/payments/direct/awaiting", organizerToken)).json();
  const row = awaiting.orders.find((order: { orderId: string }) => order.orderId === created.order.id);
  assert.ok(row, "listed for the organizer");
  assert.equal(row.amount, 1000);
  assert.equal(row.buyerName, attendee.attendeeName);
  const othersList = await (await call("GET", "/api/organizer/payments/direct/awaiting", otherOrganizerToken)).json();
  assert.ok(!othersList.orders.some((order: { orderId: string }) => order.orderId === created.order.id), "not listed for another organizer");

  const foreign = await call("POST", `/api/organizer/payments/${created.payment.id}/direct/confirm`, otherOrganizerToken, {});
  assert.equal(foreign.status, 404);
  const byBuyer = await call("POST", `/api/organizer/payments/${created.payment.id}/direct/confirm`, visitorToken, {});
  assert.ok([403, 404].includes(byBuyer.status));

  // Two confirmations at the same moment: exactly one wins.
  const [a, b] = await Promise.all([
    call("POST", `/api/organizer/payments/${created.payment.id}/direct/confirm`, organizerToken, {}),
    call("POST", `/api/organizer/payments/${created.payment.id}/direct/confirm`, organizerToken, {}),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);

  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: created.order.id }, include: { tickets: true, payment: true } });
  assert.equal(order.status, "PAID");
  assert.equal(order.payment.status, "paid");
  assert.equal(order.tickets.length, 2);
  const audit = await prisma.auditLog.findFirst({ where: { action: "payment.direct.confirmed", entityId: created.payment.id } });
  assert.ok(audit, "the confirmation is audited");
});

test("a rejected payment releases the tickets and issues nothing", async () => {
  const created = await directOrder();
  await submitReference(created.order.id, newUtr());
  const rejected = await call("POST", `/api/organizer/payments/${created.payment.id}/direct/reject`, organizerToken, { reason: "Not in my bank statement" });
  assert.equal(rejected.status, 200, JSON.stringify(await rejected.json()));
  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: created.order.id }, include: { tickets: true, payment: true, reservations: true } });
  assert.equal(order.status, "FAILED");
  assert.equal(order.payment.failureReason, "Not in my bank statement");
  assert.equal(order.tickets.length, 0);
  assert.ok(order.reservations.every((hold) => hold.status === "CANCELLED"));
});

test("after the deadline the organizer cannot confirm, and the order is closed as failed", async () => {
  const created = await directOrder();
  await submitReference(created.order.id, newUtr());
  await prisma.eventTicketReservation.updateMany({ where: { orderId: created.order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

  const late = await call("POST", `/api/organizer/payments/${created.payment.id}/direct/confirm`, organizerToken, {});
  const lateBody = await late.json();
  assert.equal(late.status, 409, JSON.stringify(lateBody));
  assert.equal(lateBody.code, "HOLD_EXPIRED");

  const closed = await closeExpiredDirectTicketPayments();
  assert.ok(closed >= 1);
  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: created.order.id }, include: { payment: true, tickets: true } });
  assert.equal(order.status, "FAILED");
  assert.equal(order.payment.failureReason, "The organizer did not confirm the payment in time");
  assert.equal(order.tickets.length, 0);
});

test("refunding a confirmed direct payment records the organizer's own refund without calling a gateway", async () => {
  const created = await directOrder();
  await submitReference(created.order.id, newUtr());
  const confirmed = await call("POST", `/api/organizer/payments/${created.payment.id}/direct/confirm`, organizerToken, {});
  assert.equal(confirmed.status, 200);

  const refund = await call("POST", `/api/organizer/payments/${created.payment.id}/refund`, organizerToken, { reason: "CUSTOMER_REQUEST", idempotencyKey: crypto.randomUUID() });
  const body = await refund.json();
  assert.equal(refund.status, 201, JSON.stringify(body));
  assert.equal(body.refund.status, "SUCCEEDED");
  assert.equal(body.refund.provider, "organizer_direct");
  assert.equal(body.payment.status, "refunded");
});
