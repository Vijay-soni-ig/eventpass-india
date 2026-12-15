import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * Card disputes (chargebacks): recorded from the signed provider webhook, the organizer is told once,
 * open ones are listed for that organizer only, a replay or an older event never undoes a newer one.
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
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { paymentId: true } });
    const paymentIds = orders.map((order) => order.paymentId);
    const disputes = await prisma.paymentDispute.findMany({ where: { paymentId: { in: paymentIds } }, select: { providerDisputeId: true } });
    for (const { providerDisputeId } of disputes) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key = ${`payment-dispute:${providerDisputeId}`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key = ${`payment-dispute:${providerDisputeId}`}`;
    }
    await prisma.paymentDispute.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("paymentDisputes cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function signup(label: string, userType: "visitor" | "exhibitor" = "visitor") {
  const email = `rr-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `rr:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `RR ${label}`, userType }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id, email };
}

async function newOrganizer(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `rr-${label}`, ts);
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
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, attendeeName: "RR Visitor", attendeeEmail: email, quantity: 1 }),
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


const get = (token: string, path: string) => fetch(`${baseUrl}${path}`, { headers: auth(token) });

/** A visitor with a paid ticket on a fresh event owned by `organizer`. */
async function setupTicket(label: string) {
  const organizer = await newOrganizer(label);
  const { eventId, ticketTypeId } = await newConference(organizer.token, `RR ${label}`);
  const buyer = await buyPaidTicket(eventId, ticketTypeId, label);
  return { organizer, eventId, buyer };
}


const secret = process.env.MOCK_PAYMENT_SECRET || "mock-payment-secret-dev-only";
async function sendDispute(paymentId: string, disputeId: string, status: string, extra: Record<string, unknown> = {}, signed = true) {
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  const raw = JSON.stringify({
    eventId: `payment.dispute.${status}:${disputeId}`,
    eventType: `payment.dispute.${status}`,
    providerPaymentId: payment.providerPaymentId,
    dispute: { id: disputeId, phase: "chargeback", amount: Number(payment.amount), currency: payment.currency, reasonCode: "fraudulent", respondBy: "2027-02-01T00:00:00Z", ...extra },
  });
  const signature = signed ? crypto.createHmac("sha256", secret).update(raw).digest("hex") : "0".repeat(64);
  const res = await fetch(`${baseUrl}/api/webhooks/payments/mock`, { method: "POST", headers: { "Content-Type": "application/json", "x-mock-signature": signature }, body: raw });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

test("a dispute is recorded once, the organizer is told, and only that organizer sees it", async () => {
  const organizer = await newOrganizer("main");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Dispute");
  const buyer = await buyPaidTicket(eventId, ticketTypeId, "disp-buyer");
  const disputeId = `disp_${crypto.randomUUID()}`;

  assert.equal((await sendDispute(buyer.paymentId, disputeId, "created", {}, false)).status, 400, "bad signature is refused");
  assert.equal((await prisma.paymentDispute.count({ where: { paymentId: buyer.paymentId } })), 0);

  const first = await sendDispute(buyer.paymentId, disputeId, "created");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const replay = await sendDispute(buyer.paymentId, disputeId, "created");
  assert.equal(replay.status, 200);
  assert.equal(replay.body.duplicate, true);

  const rows = await prisma.paymentDispute.findMany({ where: { paymentId: buyer.paymentId } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "OPEN");
  assert.equal(rows[0].reasonCode, "fraudulent");
  const intents = await prisma.$queryRaw<Array<{ event_type: string; payload: Record<string, unknown> }>>`
    SELECT event_type, payload FROM notification_intents WHERE idempotency_key = ${`payment-dispute:${disputeId}`}`;
  assert.equal(intents.length, 1, "one notice however many deliveries");
  assert.equal(intents[0].event_type, "PAYMENT_DISPUTE_OPENED");

  const mine = await (await get(organizer.token, "/api/organizer/payments/disputes")).json() as { disputes: Array<{ paymentId: string; status: string; respondBy: string }> };
  assert.equal(mine.disputes.length, 1);
  assert.equal(mine.disputes[0].paymentId, buyer.paymentId);
  const other = await newOrganizer("other");
  const otherList = await (await get(other.token, "/api/organizer/payments/disputes")).json() as { disputes: unknown[] };
  assert.equal(otherList.disputes.length, 0, "tenant isolation");

  // The booking itself is untouched.
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: buyer.ticket.id } })).status, "ACTIVE");
});

test("a dispute only moves forward: review, then lost; a late 'created' can't reopen it", async () => {
  const organizer = await newOrganizer("flow");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Dispute flow");
  const buyer = await buyPaidTicket(eventId, ticketTypeId, "disp-flow");
  const disputeId = `disp_${crypto.randomUUID()}`;
  await sendDispute(buyer.paymentId, disputeId, "created");
  await sendDispute(buyer.paymentId, disputeId, "under_review");
  assert.equal((await prisma.paymentDispute.findUniqueOrThrow({ where: { providerDisputeId: disputeId } })).status, "UNDER_REVIEW");
  await sendDispute(buyer.paymentId, disputeId, "lost");
  assert.equal((await prisma.paymentDispute.findUniqueOrThrow({ where: { providerDisputeId: disputeId } })).status, "LOST");
  // A delayed earlier event arrives late (different event id so it is not a duplicate).
  const late = await sendDispute(buyer.paymentId, disputeId, "action_required");
  assert.equal(late.status, 200);
  assert.equal((await prisma.paymentDispute.findUniqueOrThrow({ where: { providerDisputeId: disputeId } })).status, "LOST");
  // A decided dispute no longer shows as needing an answer.
  const list = await (await get(organizer.token, "/api/organizer/payments/disputes")).json() as { disputes: unknown[] };
  assert.equal(list.disputes.length, 0);
});

test("a dispute for a payment we don't know is acknowledged and ignored", async () => {
  const res = await fetch(`${baseUrl}/api/webhooks/payments/mock`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-mock-signature": crypto.createHmac("sha256", secret).update(JSON.stringify({ eventId: "x1", eventType: "payment.dispute.created", providerPaymentId: "pay_unknown", dispute: { id: "disp_x" } })).digest("hex") },
    body: JSON.stringify({ eventId: "x1", eventType: "payment.dispute.created", providerPaymentId: "pay_unknown", dispute: { id: "disp_x" } }),
  });
  assert.equal(res.status, 200);
  assert.equal((await prisma.paymentDispute.count({ where: { providerDisputeId: "disp_x" } })), 0);
});

test("a Razorpay dispute webhook is read into a normalised dispute", async () => {
  const { RazorpayProvider } = await import("../src/lib/payments/razorpay");
  const provider = new RazorpayProvider({ keyId: "rzp_test_x", keySecret: "s", webhookSecret: "w" });
  const raw = Buffer.from(JSON.stringify({
    event: "payment.dispute.created",
    payload: {
      payment: { entity: { id: "pay_ABC123", order_id: "order_XYZ", amount: 50000, currency: "INR" } },
      dispute: { entity: { id: "disp_AAA111", payment_id: "pay_ABC123", amount: 50000, currency: "INR", phase: "chargeback", reason_code: "1000", respond_by: 1801000000 } },
    },
  }));
  const event = provider.parseWebhookEvent(raw, "evt_1");
  assert.equal(event.providerPaymentId, "pay_ABC123");
  assert.equal(event.outcome, undefined, "a dispute is never a payment outcome");
  assert.equal(event.dispute?.providerDisputeId, "disp_AAA111");
  assert.equal(event.dispute?.status, "created");
  assert.equal(event.dispute?.amount, 500);
  assert.equal(event.dispute?.respondBy?.toISOString(), new Date(1801000000 * 1000).toISOString());
});
