import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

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
  assert.ok(r.token, `login must succeed for ${email}: ${JSON.stringify(r)}`);
  return r.token as string;
}

async function createTicketOrder(ticketTypeId: string, label: string, outcome: "success" | "failure" | null = "success") {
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
    quantity: 1,
  });
  createdOrderIds.push(order.id);

  if (outcome) {
    const settled = await fetch(`${baseUrl}/api/payments/${payment.id}/mock-complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
      body: JSON.stringify({ outcome }),
    });
    assert.equal(settled.status, 200, await settled.clone().text());
  }

  return payment.id as string;
}

function createPaidTicket(ticketTypeId: string, label: string) {
  return createTicketOrder(ticketTypeId, label, "success");
}

async function refund(token: string, paymentId: string, body: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refund`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// Test C — cross-tenant rejection.
test("a refund request against another organizer's payment is rejected (404, not 403 — doesn't reveal the payment exists)", async () => {
  const paymentId = await createPaidTicket("seed-tickettype-standard", "crosstenant-ticket");

  // A brand-new user, bootstrapped into their OWN separate organizer by
  // creating an exhibition — has payment:manage, but only on their own
  // tenant, which does not include the payment created above (org1's).
  const email = `phase19b-otherorg-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // requireOrganizerAccess only lets a userType:"exhibitor" (or an
    // existing organizer member) through to the bootstrap path — see
    // middleware/auth.ts. This user never actually acts as an exhibitor;
    // it's just how a from-scratch second organizer gets created for this
    // isolation test.
    body: JSON.stringify({ email, password: "testpass123", fullName: "Phase19B Other Org", userType: "exhibitor" }),
  }).then((r) => r.json());
  createdUserIds.push(signup.user.id);

  const bootstrap = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
    body: JSON.stringify({ name: "Phase19B Other Org Exhibition", ticketTypes: [], stalls: [] }),
  }).then((r) => r.json());
  assert.ok(bootstrap.exhibition?.organizerId, `organizer bootstrap must succeed: ${JSON.stringify(bootstrap)}`);

  const result = await refund(signup.token, paymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `crosstenant-${ts}` });
  assert.equal(result.status, 404, JSON.stringify(result.body));

  await prisma.exhibition.deleteMany({ where: { organizerId: bootstrap.exhibition.organizerId } });
  await prisma.organizerMembership.deleteMany({ where: { organizerId: bootstrap.exhibition.organizerId } });
  await prisma.organizer.deleteMany({ where: { id: bootstrap.exhibition.organizerId } });
});

// Test D — unauthorized role rejection.
test("an organizer role without payment:manage (scanner) cannot refund; the seeded scanner cannot", async () => {
  const paymentId = await createPaidTicket("seed-tickettype-standard", "rbac-ticket");
  const scannerToken = await login("org1.scanner@eventpass.test");

  const result = await refund(scannerToken, paymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `rbac-${ts}` });
  assert.equal(result.status, 403, JSON.stringify(result.body));
});

// Test I — free payment cannot be refunded.
test("a free payment cannot be refunded (no gateway money ever moved)", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  // A free ticket order is PAID at once on a ₹0 payment with provider "free".
  const freePaymentId = await createTicketOrder("seed-tickettype-general", "free-ticket", null);
  const freePayment = await prisma.payment.findUniqueOrThrow({ where: { id: freePaymentId } });
  assert.equal(freePayment.provider, "free");
  assert.equal(freePayment.status, "paid");
  const result = await refund(organizerToken, freePaymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `free-${ts}` });
  assert.equal(result.status, 400, JSON.stringify(result.body));
  assert.equal(result.body.code, "FREE_PAYMENT");

  const refundRows = await prisma.refund.findMany({ where: { paymentId: freePaymentId } });
  assert.equal(refundRows.length, 0, "no Refund row should have been created for a rejected free-payment request");
});

// Test J — failed payment cannot be refunded.
test("a failed payment cannot be refunded", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const failedPaymentId = await createTicketOrder("seed-tickettype-standard", "failed-ticket", "failure");
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: failedPaymentId } })).status, "failed");
  const result = await refund(organizerToken, failedPaymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `failed-${ts}` });
  assert.equal(result.status, 400, JSON.stringify(result.body));
  assert.equal(result.body.code, "PAYMENT_NOT_REFUNDABLE");
});

// Test 10 — provider failure leaves the payment's financial state correct.
test("a failed refund confirmation (provider reports failure) leaves the payment paid/unaffected, not refunded", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const paymentId = await createPaidTicket("seed-tickettype-standard", "providerfail-ticket");

  const initiated = await refund(organizerToken, paymentId, { reason: "CUSTOMER_REQUEST", idempotencyKey: `providerfail-${ts}` });
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  assert.equal(initiated.body.refund.status, "PROCESSING");

  const failed = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refunds/${initiated.body.refund.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ outcome: "failure" }),
  }).then((r) => r.json());

  assert.equal(failed.refund.status, "FAILED");
  assert.ok(failed.refund.failureReason, "a failed refund must carry a failure reason");
  assert.equal(failed.payment.status, "paid", "the payment must remain \"paid\", not silently marked refunded, when the provider reports failure");
  assert.equal(Number(failed.payment.refundedAmount), 0, "refundedAmount must not move for a failed refund");
  assert.equal(failed.totals.refundableAmount, 499, "the full amount must still be refundable after a failed attempt");
});

// Test E (refund-specific) — client cannot request a refund larger than the payment by manipulating the amount field.
test("client cannot manipulate the refund amount beyond what the original payment actually was", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const paymentId = await createPaidTicket("seed-tickettype-standard", "manipulate-ticket");

  const result = await refund(organizerToken, paymentId, { amount: 999999, reason: "CUSTOMER_REQUEST", idempotencyKey: `manipulate-${ts}` });
  assert.equal(result.status, 400, JSON.stringify(result.body));
  // A ticket order is only ever refunded whole (or a whole ticket at a time), so any other amount is invalid.
  assert.equal(result.body.code, "INVALID_AMOUNT");

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(Number(payment.refundedAmount), 0, "a rejected over-large refund request must not move refundedAmount at all");
  assert.equal(await prisma.refund.count({ where: { paymentId } }), 0, "no refund row for a rejected amount");
});


// Test K — cross-tenant rejection for refund finalization.
// Knowing both identifiers must not let another organizer complete the owner's refund.
test("another organizer cannot finalize a refund for a payment outside their tenant", async () => {
  const ownerToken = await login("org1.owner@eventpass.test");
  const paymentId = await createPaidTicket("seed-tickettype-standard", "cross-tenant-finalize");
  const initiated = await refund(ownerToken, paymentId, {
    reason: "CUSTOMER_REQUEST",
    idempotencyKey: `cross-tenant-finalize-${ts}`,
  });
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  assert.equal(initiated.body.refund.status, "PROCESSING");

  const email = `refund-finalize-otherorg-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", fullName: "Refund Finalization Other Org", userType: "exhibitor" }),
  }).then((r) => r.json());
  createdUserIds.push(signup.user.id);

  const bootstrap = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
    body: JSON.stringify({ name: "Refund Finalization Other Org Exhibition", ticketTypes: [], stalls: [] }),
  }).then((r) => r.json());
  assert.ok(bootstrap.exhibition?.organizerId, `organizer bootstrap must succeed: ${JSON.stringify(bootstrap)}`);

  const response = await fetch(
    `${baseUrl}/api/organizer/payments/${paymentId}/refunds/${initiated.body.refund.id}/mock-complete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
      body: JSON.stringify({ outcome: "success" }),
    },
  );
  assert.equal(response.status, 404, await response.text());

  const [refundRow, payment] = await Promise.all([
    prisma.refund.findUniqueOrThrow({ where: { id: initiated.body.refund.id } }),
    prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }),
  ]);
  assert.equal(refundRow.status, "PROCESSING", "cross-tenant finalization must not advance refund state");
  assert.equal(payment.status, "paid", "cross-tenant finalization must not change payment status");
  assert.equal(Number(payment.refundedAmount), 0, "cross-tenant finalization must not change refunded amount");

  await prisma.exhibition.deleteMany({ where: { organizerId: bootstrap.exhibition.organizerId } });
  await prisma.organizerMembership.deleteMany({ where: { organizerId: bootstrap.exhibition.organizerId } });
  await prisma.organizer.deleteMany({ where: { id: bootstrap.exhibition.organizerId } });
});


// Test L — refund ID must belong to the payment in the URL.
test("refund finalization rejects a refund ID paired with a different payment ID", async () => {
  const organizerToken = await login("org1.owner@eventpass.test");
  const paymentAId = await createPaidTicket("seed-tickettype-standard", "pairing-a");
  const paymentBId = await createPaidTicket("seed-tickettype-standard", "pairing-b");

  const [refundA, refundB] = await Promise.all([
    refund(organizerToken, paymentAId, {
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: `pairing-a-${ts}`,
    }),
    refund(organizerToken, paymentBId, {
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: `pairing-b-${ts}`,
    }),
  ]);
  assert.equal(refundA.status, 201, JSON.stringify(refundA.body));
  assert.equal(refundB.status, 201, JSON.stringify(refundB.body));
  assert.equal(refundA.body.refund.status, "PROCESSING");
  assert.equal(refundB.body.refund.status, "PROCESSING");

  const mismatched = await fetch(
    `${baseUrl}/api/organizer/payments/${paymentAId}/refunds/${refundB.body.refund.id}/mock-complete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
      body: JSON.stringify({ outcome: "success" }),
    },
  );
  assert.equal(mismatched.status, 404, await mismatched.text());

  const [storedRefundA, storedRefundB, paymentA, paymentB] = await Promise.all([
    prisma.refund.findUniqueOrThrow({ where: { id: refundA.body.refund.id } }),
    prisma.refund.findUniqueOrThrow({ where: { id: refundB.body.refund.id } }),
    prisma.payment.findUniqueOrThrow({ where: { id: paymentAId } }),
    prisma.payment.findUniqueOrThrow({ where: { id: paymentBId } }),
  ]);
  assert.equal(storedRefundA.status, "PROCESSING");
  assert.equal(storedRefundB.status, "PROCESSING", "mismatched identifiers must not finalize the other payment's refund");
  assert.equal(paymentA.status, "paid");
  assert.equal(paymentB.status, "paid");
  assert.equal(Number(paymentA.refundedAmount), 0);
  assert.equal(Number(paymentB.refundedAmount), 0);
});
