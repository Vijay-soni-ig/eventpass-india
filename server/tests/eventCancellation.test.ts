import assert from "node:assert/strict";
import { openDoors } from "./helpers/phase21bFixtures";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall, login } from "./helpers/entitlementFixtures";
import { processEventCancellation } from "../src/lib/eventCancellation";
import { buildQrPayload } from "../src/lib/eventTicketIssuance";

/**
 * Cancelling an event: refunds through the existing refund pipeline, notices
 * through the notification outbox, and the permission, idempotency, partial
 * failure and concurrency rules around them. PAYMENT_PROVIDER is unset in tests,
 * so every refund runs on the mock provider (pending until confirmed).
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    const paymentIds = orders.map((order) => order.paymentId);
    const cancellations = await prisma.eventCancellation.findMany({ where: { eventId: { in: eventIds } }, select: { id: true } });
    await prisma.eventCancellationItem.deleteMany({ where: { cancellationId: { in: cancellations.map((row) => row.id) } } });
    await prisma.eventCancellation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    for (const eventId of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`event-cancelled:${eventId}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`event-cancelled:${eventId}:%`}`;
    }
    const exhibitionEvents = await prisma.exhibition.findMany({ where: { eventId: { in: eventIds } }, select: { id: true } });
    const stallPayments = await prisma.stallBooking.findMany({ where: { exhibitionId: { in: exhibitionEvents.map((row) => row.id) } }, select: { paymentId: true } });
    const stallPaymentIds = stallPayments.map((row) => row.paymentId).filter((id): id is string => Boolean(id));
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: stallPaymentIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventCancellation cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function signup(label: string, userType: "visitor" | "exhibitor" = "visitor") {
  const email = `cancel-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `cancel:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Cancel ${label}`, userType }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id, email };
}

async function newOrganizer(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `cancel-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  return organizer;
}

/** A published, standalone conference with paid ticketing and check-in enabled. */
async function newConference(token: string, title: string, price = 500) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `${title} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  const eventId = body.event.id;
  eventIds.push(eventId);
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  for (const moduleType of ["TICKETING", "CHECK_IN"] as const) {
    await prisma.eventModuleEnablement.upsert({
      where: { eventId_moduleType: { eventId, moduleType } },
      create: { eventId, moduleType, enabled: true },
      update: { enabled: true },
    });
  }
  const ticketType = await prisma.eventTicketType.create({ data: { eventId, name: "General", capacity: 100, maxPerOrder: 5, price, status: "ACTIVE" } });
  return { eventId, ticketTypeId: ticketType.id };
}

async function reserve(token: string, ticketTypeId: string, email: string) {
  const res = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, attendeeName: "Cancel Visitor", attendeeEmail: email, quantity: 1 }),
  });
  return { status: res.status, body: await res.json() as { reservation?: { id: string }; error?: string } };
}

async function openOrder(token: string, reservationId: string) {
  const res = await fetch(`${baseUrl}/api/event-ticket-orders`, { method: "POST", headers: auth(token), body: JSON.stringify({ reservationId }) });
  const body = await res.json() as { order: { id: string }; payment: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  return body;
}

async function mockCapture(token: string, paymentId: string) {
  const res = await fetch(`${baseUrl}/api/payments/${paymentId}/mock-complete`, { method: "POST", headers: auth(token), body: JSON.stringify({ outcome: "success" }) });
  assert.equal(res.status, 200, await res.clone().text());
}

async function buyPaidTicket(eventId: string, ticketTypeId: string, label: string) {
  const visitor = await signup(label);
  const held = await reserve(visitor.token, ticketTypeId, visitor.email);
  assert.ok(held.body.reservation, JSON.stringify(held.body));
  const { order, payment } = await openOrder(visitor.token, held.body.reservation.id);
  await mockCapture(visitor.token, payment.id);
  const paid = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: order.id }, include: { tickets: true } });
  assert.equal(paid.status, "PAID");
  return { ...visitor, orderId: order.id, paymentId: payment.id, ticket: paid.tickets[0] };
}

const post = (token: string, path: string, body: unknown = {}) =>
  fetch(`${baseUrl}${path}`, { method: "POST", headers: auth(token), body: JSON.stringify(body) });

async function waitForCompletion(eventId: string) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const row = await prisma.eventCancellation.findUnique({ where: { eventId } });
    if (row?.status === "COMPLETED") return row;
    if (row) await processEventCancellation(row.id);
    if (Date.now() > deadline) throw new Error(`cancellation for ${eventId} did not complete: ${JSON.stringify(row)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function getStatus(token: string, eventId: string) {
  const res = await fetch(`${baseUrl}/api/events/${eventId}/cancellation`, { headers: auth(token) });
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()).cancellation as {
    status: string;
    counts: { total: number; queued: number; pending: number; refunded: number; failed: number; skipped: number };
    amounts: { pending: number; refunded: number; failed: number } | null;
    issues: Array<{ status: string; reason: string | null }>;
    canRetry: boolean;
    noticesQueued: boolean;
  };
}

async function confirmRefund(token: string, paymentId: string, refundId: string) {
  const res = await post(token, `/api/organizer/payments/${paymentId}/refunds/${refundId}/mock-complete`, { outcome: "success" });
  assert.equal(res.status, 200, await res.clone().text());
}

test("the preview counts the payment fees the organizer bears, only on money ExhibitTix collected", async () => {
  const organizer = await newOrganizer("fee-preview");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Fee preview");
  await buyPaidTicket(eventId, ticketTypeId, "fee-own");
  await buyPaidTicket(eventId, ticketTypeId, "fee-managed");
  const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { organizerId: true } });
  const orders = await prisma.eventTicketOrder.findMany({ where: { eventId }, select: { paymentId: true }, orderBy: { createdAt: "asc" } });
  await prisma.payment.update({ where: { id: orders[0].paymentId }, data: { gatewayFeeAmount: 11.8 } });
  // Half of it was refunded earlier, so only half of its fee is still to come.
  await prisma.payment.update({ where: { id: orders[1].paymentId }, data: { gatewayFeeAmount: 11.8, refundedAmount: 250, status: "partially_refunded", collectedForOrganizerId: event.organizerId } });
  try {
    const { preview } = await (await fetch(`${baseUrl}/api/events/${eventId}/cancellation/preview`, { headers: auth(organizer.token) })).json();
    assert.equal(preview.refunds.feeAmount, 5.9);
  } finally {
    await prisma.payment.update({ where: { id: orders[1].paymentId }, data: { collectedForOrganizerId: null } });
  }
});

test("cancelling refunds every paid order once, notifies holders and closes sales and check-in", async () => {
  const organizer = await newOrganizer("happy");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Happy path");
  const buyerA = await buyPaidTicket(eventId, ticketTypeId, "happy-a");
  const buyerB = await buyPaidTicket(eventId, ticketTypeId, "happy-b");
  const registrant = await signup("happy-registrant");
  await prisma.eventRegistration.create({ data: { eventId, userId: registrant.userId, fullName: "Registrant", email: registrant.email, status: "CONFIRMED", consentAccepted: true } });

  const previewRes = await fetch(`${baseUrl}/api/events/${eventId}/cancellation/preview`, { headers: auth(organizer.token) });
  assert.equal(previewRes.status, 200);
  const { preview } = await previewRes.json();
  assert.equal(preview.canCancel, true);
  assert.equal(preview.refunds.orders, 2);
  assert.equal(preview.refunds.totalAmount, 1000);
  assert.equal(preview.notices.attendees, 3, "two buyers and one registrant");
  assert.equal(preview.refunds.feeAmount, 0, "the organizer's own gateway: nothing comes off an ExhibitTix balance");

  const cancel = await post(organizer.token, `/api/events/${eventId}/cancel`, { reason: "Venue flooded" });
  assert.equal(cancel.status, 202, await cancel.clone().text());
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, "CANCELLED");

  const again = await post(organizer.token, `/api/events/${eventId}/cancel`);
  assert.equal(again.status, 409, "double cancel is rejected");
  assert.equal((await again.json()).code, "ALREADY_CANCELLED");

  await waitForCompletion(eventId);
  // Re-running a finished job must not create more refunds.
  await processEventCancellation((await prisma.eventCancellation.findUniqueOrThrow({ where: { eventId } })).id);

  for (const buyer of [buyerA, buyerB]) {
    const refunds = await prisma.refund.findMany({ where: { paymentId: buyer.paymentId } });
    assert.equal(refunds.length, 1, "exactly one refund per payment");
    assert.equal(refunds[0].reason, "EVENT_CANCELLED");
    assert.equal(refunds[0].status, "PROCESSING", "mock provider leaves the refund pending until confirmed");
    assert.equal(Number(refunds[0].amount), 500);
  }

  let status = await getStatus(organizer.token, eventId);
  assert.equal(status.status, "COMPLETED");
  assert.deepEqual({ ...status.counts }, { total: 2, queued: 0, pending: 2, refunded: 0, failed: 0, skipped: 0 });
  assert.equal(status.amounts?.pending, 1000);
  assert.equal(status.noticesQueued, true);

  // The provider confirms (the webhook in production, mock-complete here).
  for (const buyer of [buyerA, buyerB]) {
    const refund = await prisma.refund.findFirstOrThrow({ where: { paymentId: buyer.paymentId } });
    await confirmRefund(organizer.token, buyer.paymentId, refund.id);
  }
  status = await getStatus(organizer.token, eventId);
  assert.equal(status.counts.refunded, 2);
  assert.equal(status.amounts?.refunded, 1000);
  const refundedOrder = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: buyerA.orderId }, include: { tickets: true, payment: true } });
  assert.equal(refundedOrder.status, "REFUNDED");
  assert.equal(refundedOrder.payment.status, "refunded");
  assert.equal(Number(refundedOrder.payment.refundedAmount), 500, "reconciliation reads refunds from the payment row");
  assert.equal(refundedOrder.tickets[0].status, "REFUNDED");

  // Notices: one per person, in-app and email, from the backend.
  const intents = await prisma.$queryRaw<Array<{ event_type: string; payload: { userId?: string } }>>`
    SELECT event_type, payload FROM notification_intents WHERE idempotency_key LIKE ${`event-cancelled:${eventId}:%`}
  `;
  assert.equal(intents.length, 3);
  assert.ok(intents.every((row) => row.event_type === "EVENT_CANCELLED_ATTENDEE"));
  assert.deepEqual(new Set(intents.map((row) => row.payload.userId)), new Set([buyerA.userId, buyerB.userId, registrant.userId]));

  // Sales and check-in are closed.
  const visitor = await signup("happy-late");
  assert.equal((await reserve(visitor.token, ticketTypeId, visitor.email)).status, 404, "no new ticket holds");
  const scan = await post(organizer.token, "/api/event-ticket-check-ins", { qrPayload: buildQrPayload(buyerB.ticket.id, buyerB.ticket.ticketCode), eventId });
  assert.notEqual(scan.status, 200, "a cancelled event's QR no longer checks in");
  assert.equal((await prisma.eventTicketCheckIn.count({ where: { eventId } })), 0);
  assert.equal((await post(organizer.token, `/api/events/${eventId}/publish`)).status, 409, "cannot be republished");

  const audit = await prisma.auditLog.findFirst({ where: { action: "event.cancelled", entityId: eventId } });
  assert.ok(audit, "cancel is audited");
  assert.equal(await prisma.auditLog.count({ where: { action: "refund.requested", entityId: { in: [buyerA.paymentId, buyerB.paymentId] } } }), 2, "each refund is audited by the refund pipeline");
});

test("only the owning organizer's owner/admin or a super admin can cancel, and other tenants see nothing", async () => {
  const owner = await newOrganizer("rbac-owner");
  const stranger = await newOrganizer("rbac-stranger");
  const visitor = await signup("rbac-visitor");
  const { eventId } = await newConference(owner.token, "RBAC");

  for (const path of [`/api/events/${eventId}/cancellation/preview`, `/api/events/${eventId}/cancellation`]) {
    assert.equal((await fetch(`${baseUrl}${path}`, { headers: auth(stranger.token) })).status, 404, `${path} hides other tenants' events`);
  }
  assert.equal((await post(stranger.token, `/api/events/${eventId}/cancel`)).status, 404);
  assert.equal((await post(stranger.token, `/api/events/${eventId}/cancellation/retry`)).status, 404);
  assert.equal((await post(visitor.token, `/api/events/${eventId}/cancel`)).status, 403);

  // Operations can edit the event but cannot move money, so cannot cancel.
  const ops = await signup("rbac-ops", "exhibitor");
  await prisma.organizerMembership.create({ data: { organizerId: owner.organizerId, userId: ops.userId, role: "operations", status: "active" } });
  const opsCancel = await post(ops.token, `/api/events/${eventId}/cancel`);
  assert.equal(opsCancel.status, 403, await opsCancel.clone().text());
  const opsPatch = await fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(ops.token), body: JSON.stringify({ status: "CANCELLED" }) });
  assert.equal(opsPatch.status, 403, "the old PATCH path goes through the same check");
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, "PUBLISHED");

  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const adminCancel = await post(admin, `/api/platform/events/${eventId}/cancel`);
  assert.equal(adminCancel.status, 202, await adminCancel.clone().text());
  assert.ok(await prisma.eventCancellation.findUnique({ where: { eventId } }));
  await waitForCompletion(eventId);
  const adminStatus = await fetch(`${baseUrl}/api/platform/events/${eventId}/cancellation`, { headers: auth(admin) });
  assert.equal(adminStatus.status, 200);
  assert.equal((await post(owner.token, `/api/platform/events/${eventId}/cancel`)).status, 403, "the platform route is super admin only");
});

test("PATCH status CANCELLED runs the same cancel flow instead of a bare status write", async () => {
  const organizer = await newOrganizer("patch");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Patch");
  const buyer = await buyPaidTicket(eventId, ticketTypeId, "patch-buyer");

  const mixed = await fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(organizer.token), body: JSON.stringify({ status: "CANCELLED", title: "Renamed" }) });
  assert.equal(mixed.status, 400, "cancel is never bundled with other edits");

  const res = await fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(organizer.token), body: JSON.stringify({ status: "CANCELLED" }) });
  assert.equal(res.status, 200, await res.clone().text());
  await waitForCompletion(eventId);
  assert.equal(await prisma.refund.count({ where: { paymentId: buyer.paymentId, reason: "EVENT_CANCELLED" } }), 1);
});

test("a failed refund is reported, does not block the others, and can be retried", async () => {
  const organizer = await newOrganizer("partial");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Partial failure");
  const good = await buyPaidTicket(eventId, ticketTypeId, "partial-good");
  const broken = await buyPaidTicket(eventId, ticketTypeId, "partial-broken");
  const checkedIn = await buyPaidTicket(eventId, ticketTypeId, "partial-checked-in");
  await openDoors(eventId);

  const scan = await post(organizer.token, "/api/event-ticket-check-ins", { qrPayload: buildQrPayload(checkedIn.ticket.id, checkedIn.ticket.ticketCode), eventId });
  assert.equal(scan.status, 200, await scan.clone().text());

  // The provider has nothing to refund against: the pipeline marks that refund FAILED.
  const brokenPayment = await prisma.payment.findUniqueOrThrow({ where: { id: broken.paymentId } });
  await prisma.payment.update({ where: { id: broken.paymentId }, data: { providerPaymentId: null } });

  assert.equal((await post(organizer.token, `/api/events/${eventId}/cancel`)).status, 202);
  await waitForCompletion(eventId);

  let status = await getStatus(organizer.token, eventId);
  assert.equal(status.counts.pending, 1, "the good order is still refunded");
  assert.equal(status.counts.failed, 1);
  assert.equal(status.counts.skipped, 1, "a checked-in ticket is not refunded automatically");
  assert.equal(status.canRetry, true);
  assert.equal(status.issues[0].status, "failed");
  assert.match(status.issues[0].reason ?? "", /provider payment id/);
  assert.equal(await prisma.refund.count({ where: { paymentId: checkedIn.paymentId } }), 0);

  // Fix the cause, retry: a fresh attempt, the earlier failed refund stays on record.
  await prisma.payment.update({ where: { id: broken.paymentId }, data: { providerPaymentId: brokenPayment.providerPaymentId } });
  const retry = await post(organizer.token, `/api/events/${eventId}/cancellation/retry`);
  assert.equal(retry.status, 202, await retry.clone().text());
  assert.equal((await retry.json()).requeued, 1);
  await waitForCompletion(eventId);

  status = await getStatus(organizer.token, eventId);
  assert.equal(status.counts.failed, 0);
  assert.equal(status.counts.pending, 2);
  const brokenRefunds = await prisma.refund.findMany({ where: { paymentId: broken.paymentId }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(brokenRefunds.map((refund) => refund.status), ["FAILED", "PROCESSING"]);
  assert.equal(await prisma.refund.count({ where: { paymentId: good.paymentId } }), 1, "retry leaves already-requested refunds alone");

  const noop = await post(organizer.token, `/api/events/${eventId}/cancellation/retry`);
  assert.equal((await noop.json()).requeued, 0);
});

test("two simultaneous cancels and three simultaneous runners still refund each payment exactly once", async () => {
  const organizer = await newOrganizer("race");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Race");
  const buyers = [];
  for (const label of ["race-a", "race-b", "race-c"]) buyers.push(await buyPaidTicket(eventId, ticketTypeId, label));

  const responses = await Promise.all([post(organizer.token, `/api/events/${eventId}/cancel`), post(organizer.token, `/api/events/${eventId}/cancel`)]);
  assert.deepEqual(responses.map((res) => res.status).sort(), [202, 409]);
  assert.equal(await prisma.eventCancellation.count({ where: { eventId } }), 1);

  const cancellation = await prisma.eventCancellation.findUniqueOrThrow({ where: { eventId } });
  await Promise.all([processEventCancellation(cancellation.id, "runner-1"), processEventCancellation(cancellation.id, "runner-2"), processEventCancellation(cancellation.id, "runner-3")]);
  await waitForCompletion(eventId);
  for (const buyer of buyers) {
    assert.equal(await prisma.refund.count({ where: { paymentId: buyer.paymentId } }), 1, `one refund for ${buyer.email}`);
  }
});

test("a payment captured after the cancel is refunded, never left as an orphan paid order", async () => {
  const organizer = await newOrganizer("inflight");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "In flight");
  const visitor = await signup("inflight-buyer");
  const held = await reserve(visitor.token, ticketTypeId, visitor.email);
  assert.ok(held.body.reservation);
  const { order, payment } = await openOrder(visitor.token, held.body.reservation.id);

  assert.equal((await post(organizer.token, `/api/events/${eventId}/cancel`)).status, 202);
  assert.equal((await prisma.eventTicketReservation.findUniqueOrThrow({ where: { id: held.body.reservation.id } })).status, "CANCELLED", "open checkout hold is cancelled");

  // The gateway captures the money anyway (the buyer was already on the payment page).
  await mockCapture(visitor.token, payment.id);
  const after = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: order.id }, include: { tickets: true } });
  assert.notEqual(after.status, "PAID", "no ticket is issued for a cancelled event");
  assert.equal(after.tickets.length, 0);
  const refunds = await prisma.refund.findMany({ where: { paymentId: payment.id } });
  assert.equal(refunds.length, 1, "the late capture is refunded");
  assert.equal(Number(refunds[0].amount), 500);
});

test("cancelling an exhibition refunds paid stalls, releases held stalls, notifies exhibitors and stays cancelled", async () => {
  const organizer = await newOrganizer("expo");
  const exhibitionId = organizer.firstExhibitionId;
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).eventId;
  assert.ok(eventId, "bootstrap exhibition is linked to an event");
  eventIds.push(eventId);

  // Exhibitor 1 pays for a stall; exhibitor 2 holds a stall without paying.
  const paidStall = await createStall(baseUrl, organizer.token, exhibitionId, 4000);
  const heldStall = await createStall(baseUrl, organizer.token, exhibitionId, 3000);
  const payer = await applyAsExhibitor(baseUrl, exhibitionId, `cancel-expo-payer`, ts);
  const holder = await applyAsExhibitor(baseUrl, exhibitionId, `cancel-expo-holder`, ts);
  for (const participant of [payer, holder]) {
    assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, participant.participationId)).status, 200);
  }
  const paidStallId = paidStall.body.stall?.id ?? paidStall.body.id;
  const heldStallId = heldStall.body.stall?.id ?? heldStall.body.id;
  assert.equal((await post(payer.token, `/api/exhibitor/participations/${payer.participationId}/stall`, { stallId: paidStallId })).status, 200);
  assert.equal((await post(holder.token, `/api/exhibitor/participations/${holder.participationId}/stall`, { stallId: heldStallId })).status, 200);
  const pay = await post(payer.token, `/api/exhibitor/participations/${payer.participationId}/payment`);
  const payBody = await pay.json() as { payment: { id: string } };
  assert.equal(pay.status, 201, JSON.stringify(payBody));
  await mockCapture(payer.token, payBody.payment.id);
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: payer.participationId } })).status, "confirmed");

  const previewRes = await fetch(`${baseUrl}/api/events/${eventId}/cancellation/preview`, { headers: auth(organizer.token) });
  const { preview } = await previewRes.json();
  assert.equal(preview.refunds.stallBookings, 1);
  assert.equal(preview.notices.exhibitors, 2);

  const cancel = await post(organizer.token, `/api/events/${eventId}/cancel`);
  assert.equal(cancel.status, 202, await cancel.clone().text());
  assert.equal((await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).status, "cancelled");
  const released = await prisma.stall.findUniqueOrThrow({ where: { id: heldStallId } });
  assert.equal(released.status, "available", "an unpaid stall hold is released");
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: holder.participationId } })).status, "cancelled");

  await waitForCompletion(eventId);
  const refund = await prisma.refund.findFirstOrThrow({ where: { paymentId: payBody.payment.id } });
  assert.equal(refund.reason, "EVENT_CANCELLED");
  await confirmRefund(organizer.token, payBody.payment.id, refund.id);
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: payer.participationId } })).status, "cancelled");
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: paidStallId } })).status, "available");

  const exhibitorIntents = await prisma.$queryRaw<Array<{ entity_id: string }>>`
    SELECT entity_id FROM notification_intents WHERE idempotency_key LIKE ${`event-cancelled:${eventId}:exhibitor:%`}
  `;
  assert.deepEqual(new Set(exhibitorIntents.map((row) => row.entity_id)), new Set([payer.participationId, holder.participationId]));

  // The exhibition endpoint cannot quietly reopen sales.
  const reopen = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}`, { method: "PUT", headers: auth(organizer.token), body: JSON.stringify({ status: "live" }) });
  assert.equal(reopen.status, 409);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, "CANCELLED");
});

test("draft and completed events cannot be cancelled", async () => {
  const organizer = await newOrganizer("states");
  const { eventId } = await newConference(organizer.token, "States");
  await prisma.event.update({ where: { id: eventId }, data: { status: "COMPLETED" } });
  const res = await post(organizer.token, `/api/events/${eventId}/cancel`);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "NOT_CANCELLABLE");
  assert.equal(await prisma.eventCancellation.count({ where: { eventId } }), 0);
});
