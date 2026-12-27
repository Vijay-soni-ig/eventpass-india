import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall, initiatePayment, mockComplete } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

/** Bootstraps an organizer + exhibition, applies+approves one exhibitor, creates a stall, and reserves it — i.e. gets the participation to exactly "stall_reserved", the state right before payment. */
async function setUpReservedStall(label: string) {
  const { organizerId, token: organizerToken, firstExhibitionId } = await bootstrapOrganizer(baseUrl, label, ts);
  organizerIds.push(organizerId);
  const { token: exhibitorToken, participationId } = await applyAsExhibitor(baseUrl, firstExhibitionId, `${label}-exhibitor`, ts);
  const approve = await approveParticipation(baseUrl, organizerToken, firstExhibitionId, participationId);
  assert.equal(approve.status, 200, JSON.stringify(approve.body));
  const stall = await createStall(baseUrl, organizerToken, firstExhibitionId, 4000);
  assert.equal(stall.status, 201, JSON.stringify(stall.body));
  const reserve = await selectStall(baseUrl, exhibitorToken, participationId, stall.body.stall.id);
  assert.equal(reserve.status, 200, JSON.stringify(reserve.body));
  return { organizerId, organizerToken, firstExhibitionId, exhibitorToken, participationId };
}

// Test — the original P0-1 bug: initiating payment moves the participation
// to payment_pending; retrying used to always 400 with "Select and reserve
// a stall before starting payment" because the endpoint only accepted
// stall_reserved. It must now succeed and hand back the SAME order.
test("retrying payment on a fresh payment_pending attempt returns the same order, never a duplicate", async () => {
  const { exhibitorToken, participationId } = await setUpReservedStall("retry-fresh");

  const first = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status, "payment_pending");

  const retry = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.booking.id, first.body.booking.id, "a fresh, unresolved attempt must be resumed, not duplicated");
  assert.equal(retry.body.payment.id, first.body.payment.id);
  // The exhibitor must be able to carry on paying: the resumed attempt hands back its open order.
  assert.ok(retry.body.order, "a resumed attempt must return its provider order");
  assert.equal(retry.body.order.providerOrderId, first.body.order.providerOrderId);
  assert.equal(retry.body.alreadyPaid, undefined);

  const bookingCount = await prisma.stallBooking.count({ where: { exhibitionExhibitorId: participationId } });
  assert.equal(bookingCount, 1, "no second StallBooking must have been created");
});

// Test — an already-succeeded payment must never be duplicated, even if the
// client somehow calls the initiate-payment endpoint again afterward.
test("retrying payment after success returns the paid booking, never opens a second attempt", async () => {
  const { exhibitorToken, participationId } = await setUpReservedStall("retry-paid");

  const first = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const complete = await mockComplete(baseUrl, exhibitorToken, first.body.payment.id, "success");
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  assert.equal(
    (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status,
    "confirmed",
    "a successful payment must confirm the participation"
  );

  const retry = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.alreadyPaid, true);
  assert.equal(retry.body.booking.id, first.body.booking.id);

  const bookingCount = await prisma.stallBooking.count({ where: { exhibitionExhibitorId: participationId } });
  assert.equal(bookingCount, 1, "a paid stall must never get a second payment attempt");
});

// Test — a genuinely stale/abandoned attempt (old, unresolved "created"
// payment) is retired and a fresh attempt opens — this is what actually
// unblocks an exhibitor whose first attempt was abandoned, the real-world
// scenario the P0-1 finding described.
test("retrying payment after the previous attempt goes stale opens a fresh attempt, cancelling the old one", async () => {
  const { exhibitorToken, organizerToken, participationId } = await setUpReservedStall("retry-stale");

  const first = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(first.status, 201, JSON.stringify(first.body));

  // Simulate the passage of time without ever resolving the attempt —
  // exactly what "abandoned checkout, no webhook ever arrives" looks like.
  await prisma.payment.update({
    where: { id: first.body.payment.id },
    data: { createdAt: new Date(Date.now() - 20 * 60 * 1000) },
  });

  const retry = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(retry.status, 201, JSON.stringify(retry.body));
  assert.notEqual(retry.body.booking.id, first.body.booking.id, "a stale attempt must be replaced, not resumed");

  const stalePayment = await prisma.payment.findUniqueOrThrow({ where: { id: first.body.payment.id } });
  assert.equal(stalePayment.status, "cancelled", "the stale attempt must be retired via the real payment transition");

  assert.equal(
    (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status,
    "payment_pending"
  );

  // The old provider attempt may still report a real capture after it was
  // locally cancelled. It must be recorded financially and compensated,
  // without disturbing the newer active attempt or releasing its stall.
  const lateCapture = await mockComplete(baseUrl, exhibitorToken, first.body.payment.id, "success");
  assert.equal(lateCapture.status, 200, JSON.stringify(lateCapture.body));
  const oldPayment = await prisma.payment.findUniqueOrThrow({ where: { id: first.body.payment.id } });
  assert.equal(oldPayment.status, "paid", "late provider capture must be represented in the financial ledger");
  const oldBooking = await prisma.stallBooking.findFirstOrThrow({ where: { paymentId: first.body.payment.id } });
  assert.equal(oldBooking.paymentStatus, "cancelled", "late capture must not reactivate the cancelled booking");
  const compensation = await prisma.refund.findFirstOrThrow({ where: { paymentId: first.body.payment.id } });
  assert.equal(compensation.reason, "ADMINISTRATIVE");
  assert.equal(compensation.idempotencyKey, `late-payment-compensation:${first.body.payment.id}`);
  const stall = await prisma.stall.findFirstOrThrow({ where: { exhibitionExhibitorId: participationId } });
  assert.equal(stall.status, "reserved", "late capture compensation must not release a stall held by a newer payment attempt");
  assert.equal(
    (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status,
    "payment_pending"
  );

  // Completing the FRESH attempt must still correctly confirm the
  // participation — the retry path must not have left it in a broken state.
  const complete = await mockComplete(baseUrl, exhibitorToken, retry.body.payment.id, "success");
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  assert.equal(
    (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status,
    "confirmed"
  );

  // If the old capture's compensation refund completes later, it must not
  // release inventory that is now backed by the newer settled payment.
  const refundComplete = await fetch(`${baseUrl}/api/organizer/payments/${first.body.payment.id}/refunds/${compensation.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ outcome: "success" }),
  });
  assert.equal(refundComplete.status, 200, await refundComplete.text());
  const finalStall = await prisma.stall.findUniqueOrThrow({ where: { id: stall.id } });
  assert.equal(finalStall.status, "sold", "refund of an older attempt must not release a stall paid for by the newer attempt");
  assert.equal(finalStall.exhibitionExhibitorId, participationId);
  assert.equal(
    (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status,
    "confirmed"
  );
});

// Test — a failed payment (the pre-existing, always-worked path) still
// reverts the participation to stall_reserved and allows a normal retry —
// regression guard that the Phase 21B change didn't disturb this.
test("retrying payment after an explicit failure still works exactly as before", async () => {
  const { exhibitorToken, participationId } = await setUpReservedStall("retry-failed");

  const first = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const fail = await mockComplete(baseUrl, exhibitorToken, first.body.payment.id, "failure");
  assert.equal(fail.status, 200, JSON.stringify(fail.body));
  assert.equal(
    (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status,
    "stall_reserved"
  );

  const retry = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(retry.status, 201, JSON.stringify(retry.body));
  assert.notEqual(retry.body.booking.id, first.body.booking.id);

  const complete = await mockComplete(baseUrl, exhibitorToken, retry.body.payment.id, "success");
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  assert.equal(
    (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status,
    "confirmed"
  );
});

// Test — an exhibitor cannot initiate payment for a participation that
// isn't stall_reserved or payment_pending (e.g. still just "approved").
test("initiating payment on an approved-but-not-reserved participation is still rejected", async () => {
  const { organizerId, token: organizerToken, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "retry-not-reserved", ts);
  organizerIds.push(organizerId);
  const { token: exhibitorToken, participationId } = await applyAsExhibitor(baseUrl, firstExhibitionId, "retry-not-reserved-ex", ts);
  const approve = await approveParticipation(baseUrl, organizerToken, firstExhibitionId, participationId);
  assert.equal(approve.status, 200, JSON.stringify(approve.body));

  const attempt = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(attempt.status, 400, JSON.stringify(attempt.body));
});


test("only pending exhibitor applications can be cancelled", async () => {
  const { organizerId, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "cancel-pending-only", ts + 20);
  organizerIds.push(organizerId);
  const { token: exhibitorToken, participationId } = await applyAsExhibitor(baseUrl, firstExhibitionId, "cancel-pending-only-ex", ts + 20);

  const cancel = await fetch(`${baseUrl}/api/exhibitor/participations/${participationId}/cancel`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${exhibitorToken}`, "Content-Type": "application/json" },
  });
  assert.equal(cancel.status, 200, await cancel.text());
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status, "cancelled");
});

test("payment-pending and confirmed participations cannot be cancelled by the exhibitor", async () => {
  const { organizerId, exhibitorToken, participationId } = await setUpReservedStall("cancel-protected-lifecycle");
  organizerIds.push(organizerId);
  const stall = await prisma.stall.findFirstOrThrow({ where: { exhibitionExhibitorId: participationId } });

  const cancel = async () => fetch(`${baseUrl}/api/exhibitor/participations/${participationId}/cancel`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${exhibitorToken}`, "Content-Type": "application/json" },
  });

  // A live payment attempt must retain its reserved inventory until its
  // financial outcome is resolved.
  const payment = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(payment.status, 201, JSON.stringify(payment.body));
  let response = await cancel();
  assert.equal(response.status, 409);
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status, "payment_pending");
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stall.id } })).status, "reserved");

  const complete = await mockComplete(baseUrl, exhibitorToken, payment.body.payment.id, "success");
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  response = await cancel();
  assert.equal(response.status, 409);
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status, "confirmed");
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stall.id } })).status, "sold", "a successful payment must retain the sold state after rejected cancellation");
});


// They could already do this by reserving a stall first and cancelling then, so refusing it here only held them up.
test("an approved exhibitor without a stall can withdraw", async () => {
  const { organizerId, token: organizerToken, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "cancel-approved", ts + 21);
  organizerIds.push(organizerId);
  const { token: exhibitorToken, participationId } = await applyAsExhibitor(baseUrl, firstExhibitionId, "cancel-approved-ex", ts + 21);
  const approved = await approveParticipation(baseUrl, organizerToken, firstExhibitionId, participationId);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));

  const response = await fetch(`${baseUrl}/api/exhibitor/participations/${participationId}/cancel`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${exhibitorToken}`, "Content-Type": "application/json" },
  });
  assert.equal(response.status, 200);
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status, "cancelled");
});


// Concurrent stale retries must claim the booking before creating an external
// provider order. Exactly one request may open a new order for the same stall.
test("concurrent stale payment retries create only one new provider order and one active booking", async () => {
  const { exhibitorToken, participationId } = await setUpReservedStall("retry-stale-concurrent");
  const first = await initiatePayment(baseUrl, exhibitorToken, participationId);
  assert.equal(first.status, 201, JSON.stringify(first.body));

  const staleAt = new Date(Date.now() - 20 * 60 * 1000);
  await prisma.payment.update({
    where: { id: first.body.payment.id },
    data: { createdAt: staleAt },
  });

  const concurrentAttemptsStartedAt = new Date();
  const [left, right] = await Promise.all([
    initiatePayment(baseUrl, exhibitorToken, participationId),
    initiatePayment(baseUrl, exhibitorToken, participationId),
  ]);

  const responses = [left, right];
  assert.equal(responses.filter((response) => response.status === 201).length, 1,
    "exactly one concurrent request may open a new provider order");
  assert.equal(responses.filter((response) => response.status === 409).length, 1,
    "the losing request must be told that another attempt won");

  const concurrentPayments = await prisma.payment.findMany({
    where: { createdAt: { gte: concurrentAttemptsStartedAt } },
    select: { id: true, providerOrderId: true, status: true },
  });
  assert.equal(concurrentPayments.length, 2,
    "both local attempts should be recorded for auditability");
  assert.equal(concurrentPayments.filter((payment) => payment.providerOrderId !== null).length, 1,
    "only the winning attempt may create an external provider order");
  assert.equal(concurrentPayments.filter((payment) => payment.status === "cancelled").length, 1,
    "the losing local attempt must be cancelled");

  const bookings = await prisma.stallBooking.findMany({
    where: { exhibitionExhibitorId: participationId },
    include: { payment: true },
    orderBy: { createdAt: "desc" },
  });
  assert.equal(bookings.length, 2,
    "the stale booking and exactly one replacement booking must be retained");
  assert.equal(bookings[0].payment.status, "created");
  assert.equal(bookings[0].payment.providerOrderId !== null, true);

  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } });
  assert.equal(participation.status, "payment_pending");
  const stall = await prisma.stall.findFirstOrThrow({ where: { exhibitionExhibitorId: participationId } });
  assert.equal(stall.status, "reserved");

  const winner = responses.find((response) => response.status === 201)!;
  const complete = await mockComplete(baseUrl, exhibitorToken, winner.body.payment.id, "success");
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status, "confirmed");
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stall.id } })).status, "sold");
});
