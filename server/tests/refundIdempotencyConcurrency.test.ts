import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders, ticketsOfOrder } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const createdUserIds: string[] = [];
const createdOrderIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(createdOrderIds);
    if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function login(email: string, password = "DevPassword123!") {
  const r = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  }).then((res) => res.json());
  assert.ok(r.token, `login must succeed for ${email}`);
  return r.token as string;
}

async function createPaidTicket(ticketTypeId: string, label: string, quantity = 1) {
  const email = `phase19b-${label}-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", fullName: `Phase19B ${label}`, userType: "visitor" }),
  }).then((r) => r.json());
  createdUserIds.push(signup.user.id);

  const { order, payment } = await createExhibitionTicketOrder({
    buyerUserId: signup.user.id,
    exhibitionId: "seed-exhibition-1",
    ticketTypeId,
    attendeeName: `Phase19B ${label}`,
    attendeeEmail: email,
    quantity,
  });
  createdOrderIds.push(order.id);

  const settled = await fetch(`${baseUrl}/api/payments/${payment.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
    body: JSON.stringify({ outcome: "success" }),
  });
  assert.equal(settled.status, 200, await settled.clone().text());

  return { paymentId: payment.id as string, orderId: order.id, tickets: await ticketsOfOrder(order.id) };
}

async function refund(organizerToken: string, paymentId: string, body: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refund`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// Test 8 — idempotency.
test("repeating a refund request with the same idempotency key returns the same refund, never a second one", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  // One ticket of a two-ticket order: a partial refund, so a second refund row would still fit the payment.
  const { paymentId, tickets } = await createPaidTicket("seed-tickettype-standard", "idem-ticket", 2);
  const idempotencyKey = `idem-key-${ts}`;
  const body = { eventTicketId: tickets[0].id, reason: "CUSTOMER_REQUEST", idempotencyKey };

  const first = await refund(organizerToken, paymentId, body);
  assert.equal(first.status, 201, JSON.stringify(first.body));

  const second = await refund(organizerToken, paymentId, body);
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(second.body.refund.id, first.body.refund.id, "a repeated request with the same idempotency key must return the SAME refund row");

  const third = await refund(organizerToken, paymentId, body);
  assert.equal(third.body.refund.id, first.body.refund.id);

  const refundRows = await prisma.refund.findMany({ where: { paymentId } });
  assert.equal(refundRows.length, 1, "three identical requests must produce exactly one Refund row, never three");
});

// Test 9 — concurrent refund protection.
test("two concurrent refund requests against the same payment cannot together over-refund it", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  // VIP ticket, ₹1999. Two concurrent requests each ask for the whole order —
  // together ₹3998, more than the payment. Exactly one may be accepted;
  // the invariant under test is simply: successful refund total <= 1999.
  const { paymentId } = await createPaidTicket("seed-tickettype-vip", "concurrency-ticket");

  const [a, b] = await Promise.all([
    refund(organizerToken, paymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `concurrency-a-${ts}` }),
    refund(organizerToken, paymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `concurrency-b-${ts}` }),
  ]);

  const results = [a, b];
  const accepted = results.filter((r) => r.status === 201);
  const rejected = results.filter((r) => r.status !== 201);
  assert.equal(accepted.length, 1, `exactly one of the two concurrent whole-order requests against a ₹1999 payment must be accepted; got ${JSON.stringify(results.map((r) => r.status))}`);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].body.code, "EXCEEDS_REMAINING", JSON.stringify(rejected[0].body));

  // Confirm the accepted one, then verify the DB-level invariant directly.
  await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refunds/${accepted[0].body.refund.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ outcome: "success" }),
  });

  const successfulRefunds = await prisma.refund.aggregate({ where: { paymentId, status: "SUCCEEDED" }, _sum: { amount: true } });
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.ok(
    Number(successfulRefunds._sum.amount ?? 0) <= Number(payment.amount),
    `successful refund total (${successfulRefunds._sum.amount}) must never exceed the original payment (${payment.amount})`
  );
});

test("two concurrent refunds of the same ticket cannot both be accepted", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  // Two VIP tickets, ₹3998. Both requests target the same ticket with different keys,
  // so the payment alone has room for both: only the per-ticket check under the lock stops the second.
  const { paymentId, orderId, tickets } = await createPaidTicket("seed-tickettype-vip", "concurrency-same-ticket", 2);

  const results = await Promise.all([
    refund(organizerToken, paymentId, { eventTicketId: tickets[0].id, reason: "CUSTOMER_REQUEST", idempotencyKey: `same-ticket-a-${ts}` }),
    refund(organizerToken, paymentId, { eventTicketId: tickets[0].id, reason: "CUSTOMER_REQUEST", idempotencyKey: `same-ticket-b-${ts}` }),
  ]);
  const accepted = results.filter((r) => r.status === 201);
  const rejected = results.filter((r) => r.status !== 201);
  assert.equal(accepted.length, 1, JSON.stringify(results));
  assert.equal(rejected[0].body.code, "EXCEEDS_REMAINING", JSON.stringify(rejected[0].body));

  await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refunds/${accepted[0].body.refund.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ outcome: "success" }),
  });
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(Number(payment.refundedAmount), 1999, "exactly one ticket's share went back");
  assert.equal(payment.status, "partially_refunded");
  const statuses = (await ticketsOfOrder(orderId)).map((t) => t.status).sort();
  assert.deepEqual(statuses, ["ACTIVE", "REFUNDED"]);
});
