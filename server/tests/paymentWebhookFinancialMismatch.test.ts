import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { MockPaymentProvider } from "../src/lib/payments/mock";
import { RazorpayProvider } from "../src/lib/payments/razorpay";
import { getPaymentProvider } from "../src/lib/payments";
import { requestRefund } from "../src/lib/refundService";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall, initiatePayment } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const paymentIds: string[] = [];
const orphanEventIds: string[] = [];
const refundIds: string[] = [];

before(async () => {
  process.env.PAYMENT_PROVIDER = "mock";
  process.env.MOCK_PAYMENT_SECRET = "webhook-mismatch-test-secret";
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    if (paymentIds.length) {
      await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await prisma.auditLog.deleteMany({ where: { entityType: "Payment", entityId: { in: paymentIds } } });
    }
    if (orphanEventIds.length) {
      await prisma.paymentEvent.deleteMany({ where: { provider: "mock", providerEventId: { in: orphanEventIds } } });
    }
    if (refundIds.length) await prisma.refund.deleteMany({ where: { id: { in: refundIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
    delete process.env.MOCK_PAYMENT_SECRET;
  }
});

async function createProcessingRefundFixture(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `refund-early-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const exhibitor = await applyAsExhibitor(
    baseUrl,
    organizer.firstExhibitionId,
    `refund-early-${label}-exhibitor`,
    ts,
  );
  await approveParticipation(baseUrl, organizer.token, organizer.firstExhibitionId, exhibitor.participationId);
  const stall = await createStall(baseUrl, organizer.token, organizer.firstExhibitionId, 2500);
  const selected = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stall.body.stall.id);
  assert.equal(selected.status, 200, JSON.stringify(selected.body));

  const initiated = await initiatePayment(baseUrl, exhibitor.token, exhibitor.participationId);
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const paymentId = initiated.body.payment.id as string;
  paymentIds.push(paymentId);
  const initialPayment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.ok(initialPayment.providerOrderId, "fixture must have a provider order");

  const providerPaymentId = `mock-pay-refund-${label}-${ts}`;
  await prisma.payment.update({
    where: { id: paymentId },
    data: { status: "paid", providerPaymentId },
  });
  const booking = await prisma.stallBooking.findUniqueOrThrow({ where: { paymentId } });
  await prisma.stallBooking.update({ where: { id: booking.id }, data: { paymentStatus: "paid" } });

  const refundAmount = Math.round(Number(initialPayment.amount) * 50) / 100;
  const refund = await prisma.refund.create({
    data: {
      paymentId,
      amount: refundAmount,
      status: "PROCESSING",
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: `refund-early-${label}-${ts}`,
      provider: "mock",
      requestedByUserId: null,
    },
  });
  refundIds.push(refund.id);
  return { paymentId, providerPaymentId, providerOrderId: initialPayment.providerOrderId!, refund, refundAmount };
}

async function createCreatedPaymentFixture(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `webhook-id-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const exhibitor = await applyAsExhibitor(
    baseUrl,
    organizer.firstExhibitionId,
    `webhook-id-${label}-exhibitor`,
    ts,
  );
  await approveParticipation(baseUrl, organizer.token, organizer.firstExhibitionId, exhibitor.participationId);
  const stall = await createStall(baseUrl, organizer.token, organizer.firstExhibitionId, 2500);
  const selected = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stall.body.stall.id);
  assert.equal(selected.status, 200, JSON.stringify(selected.body));

  const initiated = await initiatePayment(baseUrl, exhibitor.token, exhibitor.participationId);
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const paymentId = initiated.body.payment.id as string;
  paymentIds.push(paymentId);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.ok(payment.providerOrderId, "fixture must have a provider order");
  return {
    paymentId,
    providerOrderId: payment.providerOrderId!,
    providerPaymentId: `mock-pay-webhook-id-${label}-${ts}`,
  };
}

test("a legacy null-linked payment event is claimed by its matching payment on retry", async () => {
  const fixture = await createCreatedPaymentFixture("legacy-null-event");
  const eventId = `webhook-legacy-null-link-${ts}`;
  const rawBody = JSON.stringify({
    eventId,
    eventType: "payment.failed",
    providerOrderId: fixture.providerOrderId,
    providerPaymentId: fixture.providerPaymentId,
    outcome: "failed",
    failureReason: "Provider event was acknowledged before local mapping",
  });

  // Prior releases could persist an event with paymentId=null before the
  // provider-order mapping became available. A matching retry must safely
  // attach that ledger row to the now-resolved Payment and apply the outcome.
  await prisma.paymentEvent.create({
    data: {
      provider: "mock",
      providerEventId: eventId,
      eventType: "payment.failed",
      payload: JSON.parse(rawBody),
      paymentId: null,
    },
  });

  const provider = new MockPaymentProvider();
  const replay = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
    body: rawBody,
  });
  assert.equal(replay.status, 200, await replay.clone().text());
  assert.deepEqual(await replay.json(), { received: true, duplicate: true });

  const ledger = await prisma.paymentEvent.findFirstOrThrow({
    where: { provider: "mock", providerEventId: eventId },
  });
  assert.equal(ledger.paymentId, fixture.paymentId);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(payment.status, "failed");
});

test("a provider event ID cannot settle a different payment", async () => {
  const first = await createCreatedPaymentFixture("first");
  const second = await createCreatedPaymentFixture("second");
  const eventId = `webhook-event-id-payment-collision-${ts}`;
  const provider = new MockPaymentProvider();

  async function deliver(fixture: typeof first) {
    const rawBody = JSON.stringify({
      eventId,
      eventType: "payment.failed",
      providerOrderId: fixture.providerOrderId,
      providerPaymentId: fixture.providerPaymentId,
      outcome: "failed",
      failureReason: "Signed payment failure",
    });
    return fetch(`${baseUrl}/api/webhooks/payments/mock`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
      body: rawBody,
    });
  }

  const firstDelivery = await deliver(first);
  assert.equal(firstDelivery.status, 200, await firstDelivery.clone().text());
  const firstPayment = await prisma.payment.findUniqueOrThrow({ where: { id: first.paymentId } });
  assert.equal(firstPayment.status, "failed");

  const collision = await deliver(second);
  assert.equal(collision.status, 409, await collision.clone().text());
  assert.match((await collision.json()).error, /event id conflicts/i);

  const secondPayment = await prisma.payment.findUniqueOrThrow({ where: { id: second.paymentId } });
  assert.equal(secondPayment.status, "created");
  assert.equal(secondPayment.providerPaymentId, null);
  const ledger = await prisma.paymentEvent.findMany({
    where: { provider: "mock", providerEventId: eventId },
  });
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].paymentId, first.paymentId);
});

test("a payment event ID cannot be reused to finalize a different refund", async () => {
  const sourcePayment = await createCreatedPaymentFixture("refund-source");
  const target = await createProcessingRefundFixture("event-id-collision-target");
  const eventId = `webhook-event-id-refund-collision-${ts}`;
  orphanEventIds.push(eventId);
  const provider = new MockPaymentProvider();

  const paymentBody = JSON.stringify({
    eventId,
    eventType: "payment.failed",
    providerOrderId: sourcePayment.providerOrderId,
    providerPaymentId: sourcePayment.providerPaymentId,
    outcome: "failed",
    failureReason: "Signed payment failure",
  });
  const firstDelivery = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(paymentBody) },
    body: paymentBody,
  });
  assert.equal(firstDelivery.status, 200, await firstDelivery.clone().text());

  const refundProviderId = `mock-refund-event-id-collision-${ts}`;
  const refundBody = JSON.stringify({
    eventId,
    eventType: "refund.processed",
    providerRefundId: refundProviderId,
    providerRefundReference: target.refund.id,
    providerPaymentId: target.providerPaymentId,
    providerOrderId: target.providerOrderId,
    refundAmount: target.refundAmount,
  });
  const collision = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(refundBody) },
    body: refundBody,
  });
  assert.equal(collision.status, 409, await collision.clone().text());
  assert.match((await collision.json()).error, /event id conflicts/i);

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: target.refund.id } });
  assert.equal(persistedRefund.status, "PROCESSING");
  assert.equal(persistedRefund.providerRefundId, null);
  const targetPayment = await prisma.payment.findUniqueOrThrow({
    where: { id: target.paymentId },
    include: { stallBooking: true },
  });
  assert.equal(targetPayment.status, "paid");
  assert.equal(Number(targetPayment.refundedAmount), 0);
  assert.equal(targetPayment.stallBooking?.paymentStatus, "paid");
  const ledger = await prisma.paymentEvent.findMany({
    where: { provider: "mock", providerEventId: eventId },
  });
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].paymentId, sourcePayment.paymentId);
  assert.equal(ledger[0].eventType, "payment.failed");
});

test("captured webhook amount and currency mismatches do not consume event id or mutate payment", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "webhook-money-mismatch", ts);
  organizerIds.push(organizer.organizerId);

  const exhibitor = await applyAsExhibitor(
    baseUrl,
    organizer.firstExhibitionId,
    "webhook-money-mismatch-exhibitor",
    ts,
  );
  await approveParticipation(baseUrl, organizer.token, organizer.firstExhibitionId, exhibitor.participationId);
  const stall = await createStall(baseUrl, organizer.token, organizer.firstExhibitionId, 2500);
  const selected = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stall.body.stall.id);
  assert.equal(selected.status, 200, JSON.stringify(selected.body));

  const initiated = await initiatePayment(baseUrl, exhibitor.token, exhibitor.participationId);
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const paymentId = initiated.body.payment.id as string;
  paymentIds.push(paymentId);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.ok(payment.providerOrderId, "fixture must create a provider order");
  const expectedAmount = Number(payment.amount);
  const eventId = `webhook-money-mismatch-${ts}`;
  const providerPaymentId = `mock-pay-money-mismatch-${ts}`;
  const provider = new MockPaymentProvider();

  async function deliver(amount: number, currency: string) {
    const rawBody = JSON.stringify({
      eventId,
      eventType: "payment.captured",
      providerOrderId: payment.providerOrderId,
      providerPaymentId,
      outcome: "paid",
      amount,
      currency,
    });
    return fetch(`${baseUrl}/api/webhooks/payments/mock`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Mock-Signature": provider.sign(rawBody),
      },
      body: rawBody,
    });
  }

  const wrongAmount = await deliver(expectedAmount + 1, payment.currency);
  assert.equal(wrongAmount.status, 400, await wrongAmount.clone().text());
  assert.match((await wrongAmount.json()).error, /amount mismatch/i);

  let persisted = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(persisted.status, "created");
  assert.equal(persisted.providerPaymentId, null);

  const wrongCurrency = await deliver(expectedAmount, payment.currency === "INR" ? "USD" : "INR");
  assert.equal(wrongCurrency.status, 400, await wrongCurrency.clone().text());
  assert.match((await wrongCurrency.json()).error, /currency mismatch/i);

  persisted = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(persisted.status, "created");
  assert.equal(persisted.providerPaymentId, null);

  // Reusing the same provider event ID with corrected financial details must
  // still be processed; rejected mismatches must not be recorded as handled.
  const corrected = await deliver(expectedAmount, payment.currency);
  assert.equal(corrected.status, 200, await corrected.clone().text());
  assert.deepEqual(await corrected.json(), { received: true });

  persisted = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(persisted.status, "paid");
  assert.equal(persisted.providerPaymentId, providerPaymentId);
});

test("duplicate failed webhook resumes an unapplied payment transition", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "webhook-failure-replay", ts);
  organizerIds.push(organizer.organizerId);

  const exhibitor = await applyAsExhibitor(
    baseUrl,
    organizer.firstExhibitionId,
    "webhook-failure-replay-exhibitor",
    ts,
  );
  await approveParticipation(baseUrl, organizer.token, organizer.firstExhibitionId, exhibitor.participationId);
  const stall = await createStall(baseUrl, organizer.token, organizer.firstExhibitionId, 2500);
  const selected = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stall.body.stall.id);
  assert.equal(selected.status, 200, JSON.stringify(selected.body));

  const initiated = await initiatePayment(baseUrl, exhibitor.token, exhibitor.participationId);
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const paymentId = initiated.body.payment.id as string;
  paymentIds.push(paymentId);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.ok(payment.providerOrderId, "fixture must create a provider order");

  const eventId = `webhook-failure-replay-${ts}`;
  const providerPaymentId = `mock-pay-failure-replay-${ts}`;
  const rawBody = JSON.stringify({
    eventId,
    eventType: "payment.failed",
    providerOrderId: payment.providerOrderId,
    providerPaymentId,
    outcome: "failed",
    failureReason: "Simulated provider decline",
  });

  // Model a process interruption after the event ledger insert but before
  // applyPaymentOutcome commits. The provider's retry must resume the state
  // transition rather than treating the ledger row as proof of completion.
  await prisma.paymentEvent.create({
    data: {
      provider: "mock",
      providerEventId: eventId,
      eventType: "payment.failed",
      payload: JSON.parse(rawBody),
      paymentId,
    },
  });

  const provider = new MockPaymentProvider();
  const replay = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Mock-Signature": provider.sign(rawBody),
    },
    body: rawBody,
  });
  assert.equal(replay.status, 200, await replay.clone().text());
  assert.deepEqual(await replay.json(), { received: true, duplicate: true });

  const persisted = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { stallBooking: true },
  });
  assert.equal(persisted.status, "failed");
  assert.equal(persisted.providerPaymentId, providerPaymentId);
  assert.equal(persisted.stallBooking?.paymentStatus, "failed");
  assert.equal(
    await prisma.paymentEvent.count({ where: { provider: "mock", providerEventId: eventId } }),
    1,
  );
});


test("unmapped payment outcome is not acknowledged or recorded until the provider-order mapping exists", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "webhook-unmapped-replay", ts);
  organizerIds.push(organizer.organizerId);

  const exhibitor = await applyAsExhibitor(
    baseUrl,
    organizer.firstExhibitionId,
    "webhook-unmapped-replay-exhibitor",
    ts,
  );
  await approveParticipation(baseUrl, organizer.token, organizer.firstExhibitionId, exhibitor.participationId);
  const stall = await createStall(baseUrl, organizer.token, organizer.firstExhibitionId, 2500);
  const selected = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stall.body.stall.id);
  assert.equal(selected.status, 200, JSON.stringify(selected.body));

  const initiated = await initiatePayment(baseUrl, exhibitor.token, exhibitor.participationId);
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const paymentId = initiated.body.payment.id as string;
  paymentIds.push(paymentId);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  const providerOrderId = payment.providerOrderId;
  assert.ok(providerOrderId, "fixture must create a provider order");

  const eventId = `webhook-unmapped-failure-replay-${ts}`;
  orphanEventIds.push(eventId);
  const providerPaymentId = `mock-pay-unmapped-failure-replay-${ts}`;
  const rawBody = JSON.stringify({
    eventId,
    eventType: "payment.failed",
    providerOrderId,
    providerPaymentId,
    outcome: "failed",
    failureReason: "Provider event arrived before local order mapping",
  });
  const provider = new MockPaymentProvider();

  // Simulate a verified provider event arriving before the local order mapping
  // is available. A 2xx would tell Razorpay to stop retrying even though no
  // local Payment can be updated, so the first delivery must remain unrecorded.
  await prisma.payment.update({ where: { id: paymentId }, data: { providerOrderId: null } });
  let firstDelivery: Response;
  try {
    firstDelivery = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Mock-Signature": provider.sign(rawBody),
      },
      body: rawBody,
    });
  } finally {
    await prisma.payment.update({ where: { id: paymentId }, data: { providerOrderId } });
  }

  assert.equal(firstDelivery.status, 503, await firstDelivery.clone().text());
  assert.deepEqual(await firstDelivery.json(), { error: "Payment order mapping is not available yet" });
  assert.equal(
    await prisma.paymentEvent.count({ where: { provider: "mock", providerEventId: eventId } }),
    0,
    "an uncorrelated outcome must not be acknowledged in the durable event ledger",
  );
  let persisted = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(persisted.status, "created");
  assert.equal(persisted.providerPaymentId, null);

  const retry = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Mock-Signature": provider.sign(rawBody),
    },
    body: rawBody,
  });
  assert.equal(retry.status, 200, await retry.clone().text());
  assert.deepEqual(await retry.json(), { received: true });

  const firstLedgerEntry = await prisma.paymentEvent.findFirstOrThrow({
    where: { provider: "mock", providerEventId: eventId },
  });
  assert.equal(firstLedgerEntry.paymentId, paymentId);

  persisted = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { stallBooking: true },
  });
  assert.equal(persisted.status, "failed");
  assert.equal(persisted.providerPaymentId, providerPaymentId);
  assert.equal(persisted.stallBooking?.paymentStatus, "failed");
  assert.equal(
    await prisma.paymentEvent.count({ where: { provider: "mock", providerEventId: eventId } }),
    1,
  );
});

test("early refund.processed webhook resolves the local refund before providerRefundId is persisted", async () => {
  const fixture = await createProcessingRefundFixture("first-delivery");
  const eventId = `refund-early-first-${ts}`;
  orphanEventIds.push(eventId);
  const providerRefundId = `mock-refund-early-first-${ts}`;
  const rawBody = JSON.stringify({
    eventId,
    eventType: "refund.processed",
    providerRefundId,
    providerRefundReference: fixture.refund.id,
    providerPaymentId: fixture.providerPaymentId,
    providerOrderId: fixture.providerOrderId,
    refundAmount: fixture.refundAmount,
  });
  const provider = new MockPaymentProvider();

  const response = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
    body: rawBody,
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { received: true, reconciled: true });

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: fixture.refund.id } });
  assert.equal(persistedRefund.status, "SUCCEEDED");
  assert.equal(persistedRefund.providerRefundId, providerRefundId);

  const persistedPayment = await prisma.payment.findUniqueOrThrow({
    where: { id: fixture.paymentId },
    include: { stallBooking: true },
  });
  assert.equal(persistedPayment.status, "partially_refunded");
  assert.equal(Number(persistedPayment.refundedAmount), fixture.refundAmount);
  assert.equal(persistedPayment.stallBooking?.paymentStatus, "partially_refunded");
  assert.equal(
    await prisma.paymentEvent.count({ where: { provider: "mock", providerEventId: eventId, paymentId: fixture.paymentId } }),
    1,
  );

  const duplicate = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
    body: rawBody,
  });
  assert.equal(duplicate.status, 200, await duplicate.clone().text());
  assert.deepEqual(await duplicate.json(), { received: true, duplicate: true });
  const afterDuplicate = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(Number(afterDuplicate.refundedAmount), fixture.refundAmount, "duplicate delivery must not apply the refund twice");
});

test("duplicate early refund webhook resumes an unapplied finalization using its signed local reference", async () => {
  const fixture = await createProcessingRefundFixture("persisted-before-finalize");
  const eventId = `refund-early-persisted-${ts}`;
  orphanEventIds.push(eventId);
  const providerRefundId = `mock-refund-early-persisted-${ts}`;
  const rawBody = JSON.stringify({
    eventId,
    eventType: "refund.processed",
    providerRefundId,
    providerRefundReference: fixture.refund.id,
    providerPaymentId: fixture.providerPaymentId,
    providerOrderId: fixture.providerOrderId,
    refundAmount: fixture.refundAmount,
  });
  await prisma.paymentEvent.create({
    data: {
      provider: "mock",
      providerEventId: eventId,
      eventType: "refund.processed",
      payload: JSON.parse(rawBody),
      paymentId: fixture.paymentId,
    },
  });

  const provider = new MockPaymentProvider();
  const replay = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
    body: rawBody,
  });
  assert.equal(replay.status, 200, await replay.clone().text());
  assert.deepEqual(await replay.json(), { received: true, duplicate: true, reconciled: true });

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: fixture.refund.id } });
  assert.equal(persistedRefund.status, "SUCCEEDED");
  assert.equal(persistedRefund.providerRefundId, providerRefundId);
  const persistedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(persistedPayment.status, "partially_refunded");
  assert.equal(Number(persistedPayment.refundedAmount), fixture.refundAmount);
  assert.equal(await prisma.paymentEvent.count({ where: { provider: "mock", providerEventId: eventId } }), 1);
});

test("early refund reference rejects payment-identity and amount mismatches without consuming the event", async () => {
  const fixture = await createProcessingRefundFixture("mismatch");
  const provider = new MockPaymentProvider();

  async function deliver(eventId: string, providerPaymentId: string, refundAmount: number) {
    orphanEventIds.push(eventId);
    const rawBody = JSON.stringify({
      eventId,
      eventType: "refund.processed",
      providerRefundId: `mock-refund-${eventId}`,
      providerRefundReference: fixture.refund.id,
      providerPaymentId,
      providerOrderId: fixture.providerOrderId,
      refundAmount,
    });
    return fetch(`${baseUrl}/api/webhooks/payments/mock`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
      body: rawBody,
    });
  }

  const wrongPayment = await deliver(`refund-wrong-payment-${ts}`, `other-payment-${ts}`, fixture.refundAmount);
  assert.equal(wrongPayment.status, 400, await wrongPayment.text());
  const wrongAmount = await deliver(`refund-wrong-amount-${ts}`, fixture.providerPaymentId, fixture.refundAmount + 1);
  assert.equal(wrongAmount.status, 400, await wrongAmount.text());

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: fixture.refund.id } });
  assert.equal(persistedRefund.status, "PROCESSING");
  assert.equal(persistedRefund.providerRefundId, null);
  const persistedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(persistedPayment.status, "paid");
  assert.equal(Number(persistedPayment.refundedAmount), 0);
  assert.equal(await prisma.paymentEvent.count({ where: { paymentId: fixture.paymentId } }), 0);
});

test("Razorpay refund webhook parser extracts the local refund reference from signed notes", () => {
  const provider = new RazorpayProvider();
  const event = provider.parseWebhookEvent(Buffer.from(JSON.stringify({
    event: "refund.processed",
    payload: {
      refund: {
        entity: {
          id: "rfnd_early_arrival",
          payment_id: "pay_early_arrival",
          order_id: "order_early_arrival",
          amount: 125000,
          notes: { exhibitTixRefundId: "local-refund-uuid" },
        },
      },
    },
  })), "evt_early_arrival");

  assert.equal(event.providerEventId, "evt_early_arrival");
  assert.equal(event.providerRefundId, "rfnd_early_arrival");
  assert.equal(event.providerPaymentId, "pay_early_arrival");
  assert.equal(event.providerOrderId, "order_early_arrival");
  assert.equal(event.providerRefundReference, "local-refund-uuid");
  assert.equal(event.refundAmount, 1250);
});

test("Razorpay refund request forwards the local Refund.id and preserves provider status", async () => {
  for (const status of ["processed", "pending", "failed"] as const) {
    const provider = new RazorpayProvider();
    let captured: { amount: number; notes?: Record<string, string> } | undefined;
    const stubClient = {
      payments: {
        refund: async (_providerPaymentId: string, params: { amount: number; notes?: Record<string, string> }) => {
          captured = params;
          return { id: `rfnd_${status}`, status };
        },
      },
    };
    (provider as unknown as { client: typeof stubClient | null }).client = stubClient;

    const notes = { exhibitTixRefundId: "local-refund-uuid" };
    const result = await provider.refund("pay_notes_forwarded", 1250, notes);
    assert.equal(result.providerRefundId, `rfnd_${status}`);
    assert.equal(result.status, status);
    assert.deepEqual(captured, { amount: 125000, notes });
  }
});

test("provider-declared failed refund leaves the payment paid and refunded total unchanged", async () => {
  const fixture = await createProcessingRefundFixture("provider-failed");
  await prisma.refund.delete({ where: { id: fixture.refund.id } });

  const booking = await prisma.stallBooking.findUniqueOrThrow({
    where: { paymentId: fixture.paymentId },
    select: { buyerUserId: true },
  });
  assert.ok(booking.buyerUserId, "refund requester must be the payment owner");

  const provider = getPaymentProvider();
  const originalRefund = provider.refund.bind(provider);
  let forwardedNotes: Record<string, string> | undefined;
  provider.refund = async (_providerPaymentId, _amount, notes) => {
    forwardedNotes = notes;
    return { providerRefundId: "mock-refund-failed", status: "failed", raw: { status: "failed" } };
  };

  try {
    const outcome = await requestRefund({
      paymentId: fixture.paymentId,
      amount: fixture.refundAmount,
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: `provider-failed-refund-${ts}`,
      requestedByUserId: booking.buyerUserId,
    });
    refundIds.push(outcome.refund.id);
    assert.equal(outcome.refund.status, "FAILED");
    assert.match(outcome.refund.failureReason ?? "", /provider reported the refund as failed/i);
    assert.equal(outcome.refund.providerRefundId, "mock-refund-failed");
    assert.equal(forwardedNotes?.exhibitTixRefundId, outcome.refund.id);

    const persistedPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
      include: { stallBooking: true },
    });
    assert.equal(persistedPayment.status, "paid");
    assert.equal(Number(persistedPayment.refundedAmount), 0);
    assert.equal(persistedPayment.stallBooking?.paymentStatus, "paid");
  } finally {
    provider.refund = originalRefund;
  }
});

test("ambiguous provider refund transport failure stays pending and later webhook reconciles it", async () => {
  const fixture = await createProcessingRefundFixture("transport-timeout");
  await prisma.refund.delete({ where: { id: fixture.refund.id } });
  const booking = await prisma.stallBooking.findUniqueOrThrow({
    where: { paymentId: fixture.paymentId },
    select: { buyerUserId: true },
  });
  assert.ok(booking.buyerUserId);

  const provider = getPaymentProvider();
  const originalRefund = provider.refund.bind(provider);
  let forwardedNotes: Record<string, string> | undefined;
  provider.refund = async (_providerPaymentId, _amount, notes) => {
    forwardedNotes = notes;
    throw Object.assign(new Error("socket hang up after provider accepted request"), { code: "ECONNRESET" });
  };

  let outcome: Awaited<ReturnType<typeof requestRefund>>;
  try {
    outcome = await requestRefund({
      paymentId: fixture.paymentId,
      amount: fixture.refundAmount,
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: `transport-timeout-refund-${ts}`,
      requestedByUserId: booking.buyerUserId,
    });
  } finally {
    provider.refund = originalRefund;
  }

  refundIds.push(outcome!.refund.id);
  assert.equal(outcome!.refund.status, "PROCESSING");
  assert.equal(outcome!.refund.providerRefundId, null);
  assert.equal(forwardedNotes?.exhibitTixRefundId, outcome!.refund.id);
  assert.equal(outcome!.payment.status, "paid");
  assert.equal(Number(outcome!.payment.refundedAmount), 0);

  const eventId = `refund-after-timeout-${ts}`;
  orphanEventIds.push(eventId);
  const providerRefundId = `mock-refund-after-timeout-${ts}`;
  const rawBody = JSON.stringify({
    eventId,
    eventType: "refund.processed",
    providerRefundId,
    providerRefundReference: outcome!.refund.id,
    providerPaymentId: fixture.providerPaymentId,
    providerOrderId: fixture.providerOrderId,
    refundAmount: fixture.refundAmount,
  });
  const webhook = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": new MockPaymentProvider().sign(rawBody) },
    body: rawBody,
  });
  assert.equal(webhook.status, 200, await webhook.clone().text());
  assert.deepEqual(await webhook.json(), { received: true, reconciled: true });

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: outcome!.refund.id } });
  assert.equal(persistedRefund.status, "SUCCEEDED");
  assert.equal(persistedRefund.providerRefundId, providerRefundId);
  const persistedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(persistedPayment.status, "partially_refunded");
  assert.equal(Number(persistedPayment.refundedAmount), fixture.refundAmount);
});

test("refund.failed webhook finalizes a mapped pending refund without changing payment totals", async () => {
  const fixture = await createProcessingRefundFixture("failed-mapped");
  const eventId = `refund-failed-mapped-${ts}`;
  orphanEventIds.push(eventId);
  const providerRefundId = `mock-refund-failed-mapped-${ts}`;
  await prisma.refund.update({ where: { id: fixture.refund.id }, data: { providerRefundId } });

  const rawBody = JSON.stringify({
    eventId,
    eventType: "refund.failed",
    providerRefundId,
    providerPaymentId: fixture.providerPaymentId,
    providerOrderId: fixture.providerOrderId,
    refundAmount: fixture.refundAmount,
  });
  const missingPaymentEventId = `refund-failed-missing-payment-${ts}`;
  orphanEventIds.push(missingPaymentEventId);
  const missingPaymentBody = JSON.stringify({
    eventId: missingPaymentEventId,
    eventType: "refund.failed",
    providerRefundId,
    providerOrderId: fixture.providerOrderId,
    refundAmount: fixture.refundAmount,
  });
  const missingPayment = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": new MockPaymentProvider().sign(missingPaymentBody) },
    body: missingPaymentBody,
  });
  assert.equal(missingPayment.status, 400, await missingPayment.text());
  assert.equal(await prisma.paymentEvent.count({
    where: { provider: "mock", providerEventId: missingPaymentEventId },
  }), 0);

  const provider = new MockPaymentProvider();
  const response = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
    body: rawBody,
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { received: true, reconciled: true });

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: fixture.refund.id } });
  assert.equal(persistedRefund.status, "FAILED");
  assert.equal(persistedRefund.providerRefundId, providerRefundId);
  assert.match(persistedRefund.failureReason ?? "", /provider reported the refund as failed/i);

  const persistedPayment = await prisma.payment.findUniqueOrThrow({
    where: { id: fixture.paymentId },
    include: { stallBooking: true },
  });
  assert.equal(persistedPayment.status, "paid");
  assert.equal(Number(persistedPayment.refundedAmount), 0);
  assert.equal(persistedPayment.stallBooking?.paymentStatus, "paid");

  const duplicate = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
    body: rawBody,
  });
  assert.equal(duplicate.status, 200, await duplicate.clone().text());
  assert.deepEqual(await duplicate.json(), { received: true, duplicate: true });
  const afterDuplicate = await prisma.refund.findUniqueOrThrow({ where: { id: fixture.refund.id } });
  assert.equal(afterDuplicate.status, "FAILED");
});

test("duplicate early refund.failed webhook resumes an unapplied failure using its signed local reference", async () => {
  const fixture = await createProcessingRefundFixture("failed-early-replay");
  const eventId = `refund-failed-early-replay-${ts}`;
  orphanEventIds.push(eventId);
  const providerRefundId = `mock-refund-failed-early-replay-${ts}`;
  const rawBody = JSON.stringify({
    eventId,
    eventType: "refund.failed",
    providerRefundId,
    providerRefundReference: fixture.refund.id,
    providerPaymentId: fixture.providerPaymentId,
    providerOrderId: fixture.providerOrderId,
    refundAmount: fixture.refundAmount,
  });

  // Simulate a process interruption after the signed event was recorded but
  // before the local PROCESSING refund was finalized.
  await prisma.paymentEvent.create({
    data: {
      provider: "mock",
      providerEventId: eventId,
      eventType: "refund.failed",
      payload: JSON.parse(rawBody),
      paymentId: fixture.paymentId,
    },
  });

  const provider = new MockPaymentProvider();
  const replay = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
    body: rawBody,
  });
  assert.equal(replay.status, 200, await replay.clone().text());
  assert.deepEqual(await replay.json(), { received: true, duplicate: true, reconciled: true });

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: fixture.refund.id } });
  assert.equal(persistedRefund.status, "FAILED");
  assert.equal(persistedRefund.providerRefundId, providerRefundId);
  const persistedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(persistedPayment.status, "paid");
  assert.equal(Number(persistedPayment.refundedAmount), 0);
});

test("early refund.failed webhook rejects payment and amount mismatches without consuming the event", async () => {
  const fixture = await createProcessingRefundFixture("failed-mismatch");
  const provider = new MockPaymentProvider();

  async function deliver(eventId: string, providerPaymentId: string, refundAmount: number) {
    orphanEventIds.push(eventId);
    const rawBody = JSON.stringify({
      eventId,
      eventType: "refund.failed",
      providerRefundId: `mock-refund-${eventId}`,
      providerRefundReference: fixture.refund.id,
      providerPaymentId,
      providerOrderId: fixture.providerOrderId,
      refundAmount,
    });
    return fetch(`${baseUrl}/api/webhooks/payments/mock`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Mock-Signature": provider.sign(rawBody) },
      body: rawBody,
    });
  }

  const wrongPaymentId = `refund-failed-wrong-payment-${ts}`;
  const wrongPayment = await deliver(wrongPaymentId, `other-payment-${ts}`, fixture.refundAmount);
  assert.equal(wrongPayment.status, 400, await wrongPayment.text());

  const wrongAmountId = `refund-failed-wrong-amount-${ts}`;
  const wrongAmount = await deliver(wrongAmountId, fixture.providerPaymentId, fixture.refundAmount + 1);
  assert.equal(wrongAmount.status, 400, await wrongAmount.text());

  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: fixture.refund.id } });
  assert.equal(persistedRefund.status, "PROCESSING");
  assert.equal(persistedRefund.providerRefundId, null);
  const persistedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(persistedPayment.status, "paid");
  assert.equal(Number(persistedPayment.refundedAmount), 0);
  assert.equal(await prisma.paymentEvent.count({
    where: { provider: "mock", providerEventId: { in: [wrongPaymentId, wrongAmountId] } },
  }), 0);
});


test("definitive provider HTTP 4xx rejection fails the refund without changing payment totals", async () => {
  const fixture = await createProcessingRefundFixture("provider-http-rejected");
  await prisma.refund.delete({ where: { id: fixture.refund.id } });
  const booking = await prisma.stallBooking.findUniqueOrThrow({
    where: { paymentId: fixture.paymentId },
    select: { buyerUserId: true },
  });
  assert.ok(booking.buyerUserId);

  const provider = getPaymentProvider();
  const originalRefund = provider.refund.bind(provider);
  provider.refund = async () => {
    throw {
      statusCode: 400,
      error: { code: "BAD_REQUEST_ERROR", description: "invalid request sent" },
    };
  };

  try {
    const outcome = await requestRefund({
      paymentId: fixture.paymentId,
      amount: fixture.refundAmount,
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: `provider-http-rejected-refund-${ts}`,
      requestedByUserId: booking.buyerUserId,
    });
    refundIds.push(outcome.refund.id);
    assert.equal(outcome.refund.status, "FAILED");
    assert.equal(outcome.refund.failureReason, "Payment provider rejected the refund request (HTTP 400)");
    assert.equal(outcome.refund.providerRefundId, null);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
      include: { stallBooking: true },
    });
    assert.equal(payment.status, "paid");
    assert.equal(Number(payment.refundedAmount), 0);
    assert.equal(payment.stallBooking?.paymentStatus, "paid");
  } finally {
    provider.refund = originalRefund;
  }
});

test("provider HTTP 5xx remains PROCESSING because the refund outcome is ambiguous", async () => {
  const fixture = await createProcessingRefundFixture("provider-http-ambiguous");
  await prisma.refund.delete({ where: { id: fixture.refund.id } });
  const booking = await prisma.stallBooking.findUniqueOrThrow({
    where: { paymentId: fixture.paymentId },
    select: { buyerUserId: true },
  });
  assert.ok(booking.buyerUserId);

  const provider = getPaymentProvider();
  const originalRefund = provider.refund.bind(provider);
  provider.refund = async () => {
    throw {
      statusCode: 503,
      error: { code: "SERVER_ERROR", description: "temporary provider failure" },
    };
  };

  try {
    const outcome = await requestRefund({
      paymentId: fixture.paymentId,
      amount: fixture.refundAmount,
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: `provider-http-ambiguous-refund-${ts}`,
      requestedByUserId: booking.buyerUserId,
    });
    refundIds.push(outcome.refund.id);
    assert.equal(outcome.refund.status, "PROCESSING");
    assert.equal(outcome.refund.providerRefundId, null);

    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
    assert.equal(payment.status, "paid");
    assert.equal(Number(payment.refundedAmount), 0);
  } finally {
    provider.refund = originalRefund;
  }
});
