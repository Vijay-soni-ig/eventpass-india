import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders, ticketsOfOrder } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

// Cleanup bookkeeping.
const createdUserIds: string[] = [];
const createdOrderIds: string[] = [];
const createdStallBookingIds: string[] = [];
let stallParticipationId: string | undefined;
let exhibitorBusinessUserId: string | undefined;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
  // Resolve payment ids BEFORE deleting the bookings that point to them —
  // the relation-based lookup below only works while those bookings still
  // exist.
  const paymentIds = (
    await prisma.payment.findMany({
      where: { OR: [{ eventTicketOrder: { id: { in: createdOrderIds } } }, { stallBooking: { id: { in: createdStallBookingIds } } }] },
      select: { id: true },
    })
  ).map((p) => p.id);
  if (paymentIds.length) await prisma.auditLog.deleteMany({ where: { entityType: "Payment", entityId: { in: paymentIds } } });
  await deleteExhibitionTicketOrders(createdOrderIds);

  if (createdStallBookingIds.length) await prisma.stallBooking.deleteMany({ where: { id: { in: createdStallBookingIds } } });
  if (stallParticipationId) {
    await prisma.stall.updateMany({ where: { exhibitionExhibitorId: stallParticipationId }, data: { status: "available", exhibitionExhibitorId: null } });
    await prisma.exhibitionExhibitor.deleteMany({ where: { id: stallParticipationId } });
  }
  // Refunds/payments cascade-clean via their owning booking's payment id —
  // delete payments explicitly since Refund has onDelete: Restrict.
  if (paymentIds.length) {
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.auditLog.deleteMany({ where: { entityType: "Payment", entityId: { in: paymentIds } } });
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  }
  if (exhibitorBusinessUserId) {
    await prisma.exhibitorMembership.deleteMany({ where: { userId: exhibitorBusinessUserId } });
    await prisma.exhibitorBusiness.deleteMany({ where: { ownerId: exhibitorBusinessUserId } });
  }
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
  assert.ok(r.token, `login must succeed for ${email}: ${JSON.stringify(r)}`);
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

  const paidPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
  const tickets = await ticketsOfOrder(order.id);
  assert.equal(tickets.length, quantity, "settling the order must issue one ticket per person");
  return { orderId: order.id, paymentId: payment.id, payment: paidPayment, tickets };
}

/** Fresh exhibitor business + a paid stall payment, isolated from every other test file's fixtures (own stall, own participation). */
async function createPaidStall() {
  const email = `phase19b-stallbiz-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", fullName: "Phase19B Stall Biz", userType: "exhibitor", companyName: "Phase19B Stall Biz Exhibits" }),
  }).then((r) => r.json());
  exhibitorBusinessUserId = signup.user.id;
  createdUserIds.push(signup.user.id);
  const exhibitorToken = signup.token as string;

  const apply = await fetch(`${baseUrl}/api/exhibitor/participations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorToken}` },
    body: JSON.stringify({ exhibitionId: "seed-exhibition-1" }),
  }).then((r) => r.json());
  stallParticipationId = apply.participation.id;

  const organizerToken = await login("org1.owner@eventpass.test");
  const approve = await fetch(`${baseUrl}/api/exhibitions/seed-exhibition-1/exhibitors/${stallParticipationId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ status: "approved" }),
  }).then((r) => r.json());
  assert.equal(approve.participant?.status, "approved", `approval must succeed: ${JSON.stringify(approve)}`);

  const select = await fetch(`${baseUrl}/api/exhibitor/participations/${stallParticipationId}/stall`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorToken}` },
    body: JSON.stringify({ stallId: "seed-stall-b03" }),
  }).then((r) => r.json());
  assert.equal(select.participation?.status, "stall_reserved", `stall selection must succeed: ${JSON.stringify(select)}`);

  const pay = await fetch(`${baseUrl}/api/exhibitor/participations/${stallParticipationId}/payment`, {
    method: "POST",
    headers: { Authorization: `Bearer ${exhibitorToken}` },
  }).then((r) => r.json());
  assert.ok(pay.payment?.id, `stall payment initiation must succeed: ${JSON.stringify(pay)}`);
  createdStallBookingIds.push(pay.booking.id);

  await fetch(`${baseUrl}/api/payments/${pay.payment.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorToken}` },
    body: JSON.stringify({ outcome: "success" }),
  }).then((r) => r.json());

  const paidPayment = await prisma.payment.findUniqueOrThrow({ where: { id: pay.payment.id } });
  return { bookingId: pay.booking.id, paymentId: pay.payment.id, payment: paidPayment };
}

async function refund(organizerToken: string, paymentId: string, body: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refund`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function mockCompleteRefund(organizerToken: string, paymentId: string, refundId: string, outcome: "success" | "failure") {
  const res = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refunds/${refundId}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ outcome }),
  });
  return { status: res.status, body: await res.json() };
}

// Test 1 (full ticket refund) + Test 16 (original amount preserved) + Test 17 (pricing version preserved) + Test 15 (audit) + Test 19 (status transitions).
test("full ticket refund: payment moves paid -> refunded, original amount/pricingVersion untouched, audit record written", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { orderId, paymentId, payment: original } = await createPaidTicket("seed-tickettype-standard", "full-ticket");
  assert.equal(original.status, "paid");
  assert.equal(Number(original.amount), 499);

  const initiated = await refund(organizerToken, paymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `full-ticket-${ts}` });
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  assert.equal(initiated.body.refund.status, "PROCESSING");

  const completed = await mockCompleteRefund(organizerToken, paymentId, initiated.body.refund.id, "success");
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  assert.equal(completed.body.refund.status, "SUCCEEDED");
  assert.equal(completed.body.payment.status, "refunded");
  assert.equal(Number(completed.body.payment.refundedAmount), 499);
  assert.equal(completed.body.totals.refundableAmount, 0);

  // Original financial history untouched.
  const finalPayment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(Number(finalPayment.amount), 499, "original amount must never be rewritten");
  assert.equal(Number(finalPayment.baseAmount), 499);
  assert.equal(finalPayment.pricingVersionId, original.pricingVersionId, "refund must never change which PricingVersion the original sale referenced");

  const auditRows = await prisma.auditLog.findMany({ where: { entityType: "Payment", entityId: paymentId }, orderBy: { createdAt: "asc" } });
  assert.ok(auditRows.some((r) => r.action === "refund.requested"), "expected a refund.requested audit row");
  assert.ok(auditRows.some((r) => r.action === "refund.succeeded"), "expected a refund.succeeded audit row");

  // The ticket order and its tickets follow the payment.
  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: orderId } });
  assert.equal(order.status, "REFUNDED");
  const tickets = await ticketsOfOrder(orderId);
  assert.ok(tickets.length > 0 && tickets.every((t) => t.status === "REFUNDED"), "every ticket of a fully refunded order is refunded");
});

// Test 2 (partial ticket refund) + Test 7 (reconciliation) + Test 6 (multiple refunds) + Test 18 (refund history).
// An Event ticket order is refunded whole tickets at a time: a two-ticket order is refunded one ticket, then the other.
test("partial ticket refund: reconciles to the remaining refundable amount, then a second partial refund completes it, history is accurate", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { orderId, paymentId, tickets } = await createPaidTicket("seed-tickettype-vip", "partial-ticket", 2);

  const slice = await refund(organizerToken, paymentId, { amount: 999, reason: "CUSTOMER_REQUEST", idempotencyKey: `partial-ticket-0-${ts}` });
  assert.equal(slice.status, 400, "a slice of an order that is not whole tickets must be rejected");
  assert.equal(slice.body.code, "INVALID_AMOUNT");

  const first = await refund(organizerToken, paymentId, { eventTicketId: tickets[0].id, reason: "CUSTOMER_REQUEST", idempotencyKey: `partial-ticket-1-${ts}` });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(Number(first.body.refund.amount), 1999, "one ticket is refunded at its share of the order");
  await mockCompleteRefund(organizerToken, paymentId, first.body.refund.id, "success");

  const afterFirst = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}`, { headers: { Authorization: `Bearer ${organizerToken}` } }).then((r) => r.json());
  assert.equal(afterFirst.payment.status, "partially_refunded");
  assert.equal(Number(afterFirst.payment.refundedAmount), 1999);
  assert.equal(afterFirst.totals.refundableAmount, 1999, `3998 - 1999 = 1999, got ${JSON.stringify(afterFirst.totals)}`);
  assert.equal(afterFirst.refunds.length, 1);
  const midTickets = await ticketsOfOrder(orderId);
  assert.deepEqual(midTickets.map((t) => t.status).sort(), ["ACTIVE", "REFUNDED"], "only the refunded ticket stops working");
  assert.equal((await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: orderId } })).status, "PAID");

  // Second refund for the remaining amount (omit `amount` -> server fills in the full remainder).
  const second = await refund(organizerToken, paymentId, { reason: "ADMINISTRATIVE", idempotencyKey: `partial-ticket-2-${ts}` });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  await mockCompleteRefund(organizerToken, paymentId, second.body.refund.id, "success");

  const afterSecond = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}`, { headers: { Authorization: `Bearer ${organizerToken}` } }).then((r) => r.json());
  assert.equal(afterSecond.payment.status, "refunded");
  assert.equal(Number(afterSecond.payment.refundedAmount), 3998);
  assert.equal(afterSecond.totals.refundableAmount, 0);
  assert.equal(afterSecond.refunds.length, 2);
  assert.equal((await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: orderId } })).status, "REFUNDED");
  assert.ok((await ticketsOfOrder(orderId)).every((t) => t.status === "REFUNDED"));
  // Breakdown reconciliation: baseAmount + fee + tax - discount == amount (Phase 19A invariant), independent of refunds.
  assert.equal(
    Number(afterSecond.payment.baseAmount) + Number(afterSecond.payment.platformFeeAmount) + Number(afterSecond.payment.taxAmount) - Number(afterSecond.payment.discountAmount),
    Number(afterSecond.payment.amount)
  );
});

test("checked-in exhibition tickets cannot be refunded", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { orderId, paymentId } = await createPaidTicket("seed-tickettype-standard", "checked-in-refund-block");
  await prisma.eventTicket.updateMany({
    where: { eventTicketOrderId: orderId },
    data: { status: "USED", checkedInAt: new Date() },
  });

  const response = await refund(organizerToken, paymentId, {
    reason: "CUSTOMER_REQUEST",
    idempotencyKey: `checked-in-refund-block-${ts}`,
  });
  assert.equal(response.status, 400, JSON.stringify(response.body));
  assert.equal(response.body.code, "PAYMENT_NOT_REFUNDABLE");
  assert.match(response.body.error, /checked-in (event )?ticket cannot be refunded/i);

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(payment.status, "paid");
  assert.equal(Number(payment.refundedAmount), 0);
  assert.equal(await prisma.refund.count({ where: { paymentId } }), 0);
});

// Test 5 (refund amount validation).
test("refund amount validation: cannot exceed the original amount or the remaining refundable amount, cannot be zero/negative", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { paymentId } = await createPaidTicket("seed-tickettype-standard", "validation-ticket");

  // A ticket order is refunded whole: any amount other than what is left is rejected, more or less.
  const tooMuch = await refund(organizerToken, paymentId, { amount: 500, reason: "CUSTOMER_REQUEST", idempotencyKey: `validation-1-${ts}` });
  assert.equal(tooMuch.status, 400, JSON.stringify(tooMuch.body));
  assert.equal(tooMuch.body.code, "INVALID_AMOUNT");

  const slice = await refund(organizerToken, paymentId, { amount: 100, reason: "CUSTOMER_REQUEST", idempotencyKey: `validation-1b-${ts}` });
  assert.equal(slice.status, 400, JSON.stringify(slice.body));
  assert.equal(slice.body.code, "INVALID_AMOUNT");

  const zero = await refund(organizerToken, paymentId, { amount: 0, reason: "CUSTOMER_REQUEST", idempotencyKey: `validation-2-${ts}` });
  assert.equal(zero.status, 400, "amount 0 must be rejected by request validation");

  const negative = await refund(organizerToken, paymentId, { amount: -50, reason: "CUSTOMER_REQUEST", idempotencyKey: `validation-3-${ts}` });
  assert.equal(negative.status, 400, "a negative amount must be rejected by request validation");

  // Now actually refund it in full, then prove a further refund is rejected — "no second full refund after already fully refunded".
  const full = await refund(organizerToken, paymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `validation-4-${ts}` });
  await mockCompleteRefund(organizerToken, paymentId, full.body.refund.id, "success");

  const afterFull = await refund(organizerToken, paymentId, { amount: 1, reason: "CUSTOMER_REQUEST", idempotencyKey: `validation-5-${ts}` });
  assert.equal(afterFull.status, 400, JSON.stringify(afterFull.body));
  assert.equal(afterFull.body.code, "PAYMENT_NOT_REFUNDABLE");
});

// Test 3 + 4 (full and partial stall refund) — stall allocation state.
test("stall refund: a full refund releases the stall/participation, a partial refund does not", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { paymentId } = await createPaidStall();

  const stallBefore = await prisma.stall.findUniqueOrThrow({ where: { id: "seed-stall-b03" } });
  assert.equal(stallBefore.status, "sold");

  const partial = await refund(organizerToken, paymentId, { amount: 1000, reason: "ADMINISTRATIVE", idempotencyKey: `stall-partial-${ts}` });
  assert.equal(partial.status, 201, JSON.stringify(partial.body));
  await mockCompleteRefund(organizerToken, paymentId, partial.body.refund.id, "success");

  const stallAfterPartial = await prisma.stall.findUniqueOrThrow({ where: { id: "seed-stall-b03" } });
  assert.equal(stallAfterPartial.status, "sold", "a partial refund must never release the stall");
  assert.equal(stallAfterPartial.exhibitionExhibitorId, stallParticipationId);

  const full = await refund(organizerToken, paymentId, { reason: "ADMINISTRATIVE", idempotencyKey: `stall-full-${ts}` });
  assert.equal(full.status, 201, JSON.stringify(full.body));
  await mockCompleteRefund(organizerToken, paymentId, full.body.refund.id, "success");

  const stallAfterFull = await prisma.stall.findUniqueOrThrow({ where: { id: "seed-stall-b03" } });
  assert.equal(stallAfterFull.status, "available", "a full refund must release the stall");
  assert.equal(stallAfterFull.exhibitionExhibitorId, null);
  assert.equal(stallAfterFull.reservedAt, null, "released inventory must not retain reservation timestamps");

  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: stallParticipationId! } });
  assert.equal(participation.status, "cancelled");
});


test("refund webhook rejects a signed provider payload when the refund amount does not match the local ledger", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { paymentId, payment: paidPayment } = await createPaidTicket("seed-tickettype-standard", "webhook-amount-mismatch");

  const initiated = await refund(organizerToken, paymentId, {
    reason: "ADMINISTRATIVE",
    idempotencyKey: `webhook-amount-mismatch-${ts}`,
  });
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  assert.equal(initiated.body.refund.status, "PROCESSING");
  const providerRefundId = initiated.body.refund.providerRefundId;
  assert.ok(providerRefundId);

  const providerPaymentId = paidPayment.providerPaymentId;
  const providerOrderId = paidPayment.providerOrderId;
  assert.ok(providerPaymentId);
  assert.ok(providerOrderId);

  const payload = {
    eventId: `refund.processed:${providerRefundId}`,
    eventType: "refund.processed",
    providerRefundId,
    providerPaymentId,
    providerOrderId,
    refundAmount: 999,
    outcome: "refunded",
  };
  const raw = JSON.stringify(payload);
  const secret = process.env.MOCK_PAYMENT_SECRET || "mock-payment-secret-dev-only";
  const signature = crypto.createHmac("sha256", secret).update(raw).digest("hex");

  const response = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": signature },
    body: raw,
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Refund amount mismatch" });

  const refundRow = await prisma.refund.findUniqueOrThrow({ where: { id: initiated.body.refund.id } });
  assert.equal(refundRow.status, "PROCESSING", "mismatched provider data must never finalize the refund");
  assert.equal(Number((await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).refundedAmount), 0);
});

test("a replayed processed refund webhook retries finalization when its event is already recorded", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { paymentId, payment: paidPayment, tickets } = await createPaidTicket("seed-tickettype-standard", "webhook-replay-recovery", 2);
  const initiated = await refund(organizerToken, paymentId, {
    eventTicketId: tickets[0].id,
    reason: "ADMINISTRATIVE",
    idempotencyKey: "webhook-replay-recovery-" + ts,
  });
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  assert.equal(initiated.body.refund.status, "PROCESSING");
  const providerRefundId = initiated.body.refund.providerRefundId as string;
  assert.ok(providerRefundId);
  assert.ok(paidPayment.providerPaymentId);
  assert.ok(paidPayment.providerOrderId);

  const providerEventId = "refund.processed:" + providerRefundId + ":recovery-" + ts;
  const payload = {
    eventId: providerEventId,
    eventType: "refund.processed",
    providerRefundId,
    providerPaymentId: paidPayment.providerPaymentId,
    providerOrderId: paidPayment.providerOrderId,
    refundAmount: Number(initiated.body.refund.amount),
    outcome: "refunded",
  };
  // Simulate a previous delivery that committed its event record before
  // refund finalization failed. The provider retry must recover local state.
  await prisma.paymentEvent.create({
    data: {
      provider: "mock",
      providerEventId,
      eventType: payload.eventType,
      payload,
      paymentId,
    },
  });

  const rawBody = JSON.stringify(payload);
  const secret = process.env.MOCK_PAYMENT_SECRET || "mock-payment-secret-dev-only";
  const signature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const replay = await fetch(baseUrl + "/api/webhooks/payments/mock", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": signature },
    body: rawBody,
  });
  const replayBody = await replay.json();
  assert.equal(replay.status, 200, JSON.stringify(replayBody));
  assert.deepEqual(replayBody, { received: true, duplicate: true, reconciled: true });

  const [finalRefund, finalPayment, successAuditCount, webhookCount] = await Promise.all([
    prisma.refund.findUniqueOrThrow({ where: { id: initiated.body.refund.id } }),
    prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    prisma.auditLog.count({ where: { entityType: "Payment", entityId: paymentId, action: "refund.succeeded" } }),
    prisma.paymentEvent.count({ where: { provider: "mock", providerEventId } }),
  ]);
  assert.equal(finalRefund.status, "SUCCEEDED");
  assert.equal(finalRefund.providerRefundId, providerRefundId);
  assert.equal(Number(finalPayment.refundedAmount), Number(initiated.body.refund.amount));
  assert.equal(finalPayment.status, "partially_refunded");
  assert.equal(successAuditCount, 1, "replay recovery must finalize and audit exactly once");
  assert.equal(webhookCount, 1, "replay must not create a second webhook event");
});

test("concurrent success callbacks finalize a refund exactly once", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { paymentId, payment: original } = await createPaidTicket("seed-tickettype-standard", "concurrent-finalize");
  const initiated = await refund(organizerToken, paymentId, {
    reason: "CUSTOMER_REQUEST",
    idempotencyKey: `concurrent-finalize-${ts}`,
  });
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const refundId = initiated.body.refund.id as string;

  const results = await Promise.all([
    mockCompleteRefund(organizerToken, paymentId, refundId, "success"),
    mockCompleteRefund(organizerToken, paymentId, refundId, "success"),
  ]);
  assert.deepEqual(results.map((result) => result.status), [200, 200]);

  const [finalPayment, finalRefund, succeededAuditCount] = await Promise.all([
    prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    prisma.refund.findUniqueOrThrow({ where: { id: refundId } }),
    prisma.auditLog.count({
      where: { entityType: "Payment", entityId: paymentId, action: "refund.succeeded" },
    }),
  ]);
  assert.equal(finalRefund.status, "SUCCEEDED");
  assert.equal(Number(finalPayment.refundedAmount), Number(original.amount), "concurrent callbacks must not add the same refund amount twice");
  assert.equal(finalPayment.status, "refunded");
  assert.equal(succeededAuditCount, 1, "an idempotent duplicate callback must not emit a second refund.succeeded audit event");
});
test("concurrent success and failure callbacks preserve one terminal refund outcome", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const { paymentId, payment: original } = await createPaidTicket("seed-tickettype-standard", "concurrent-terminal-race");
  const initiated = await refund(organizerToken, paymentId, {
    reason: "CUSTOMER_REQUEST",
    idempotencyKey: `concurrent-terminal-race-${ts}`,
  });
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const refundId = initiated.body.refund.id as string;

  const results = await Promise.all([
    mockCompleteRefund(organizerToken, paymentId, refundId, "success"),
    mockCompleteRefund(organizerToken, paymentId, refundId, "failure"),
  ]);
  assert.deepEqual(results.map((result) => result.status), [200, 200]);

  const [finalPayment, finalRefund, succeededAuditCount, failedAuditCount] = await Promise.all([
    prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    prisma.refund.findUniqueOrThrow({ where: { id: refundId } }),
    prisma.auditLog.count({ where: { entityType: "Payment", entityId: paymentId, action: "refund.succeeded" } }),
    prisma.auditLog.count({ where: { entityType: "Payment", entityId: paymentId, action: "refund.failed" } }),
  ]);

  assert.ok(["SUCCEEDED", "FAILED"].includes(finalRefund.status));
  assert.equal(succeededAuditCount + failedAuditCount, 1, "only the callback that wins finalization may emit a terminal audit event");
  if (finalRefund.status === "SUCCEEDED") {
    assert.equal(Number(finalPayment.refundedAmount), Number(original.amount));
    assert.equal(finalPayment.status, "refunded");
    assert.equal(succeededAuditCount, 1);
    assert.equal(failedAuditCount, 0);
  } else {
    assert.equal(Number(finalPayment.refundedAmount), 0);
    assert.equal(finalPayment.status, "paid");
    assert.equal(succeededAuditCount, 0);
    assert.equal(failedAuditCount, 1);
  }
});
