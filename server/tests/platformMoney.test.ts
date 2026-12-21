import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";

/**
 * (Super admin side.) Refund requests: a visitor asks to cancel one paid ticket, an exhibitor asks to cancel a paid stall,
 * and the organizer approves (which runs the normal refund pipeline, once) or declines. Covers
 * ownership, tenant isolation, duplicate and concurrent decisions.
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
    const exhibitions = await prisma.exhibition.findMany({ where: { eventId: { in: eventIds } }, select: { id: true } });
    const stallPayments = await prisma.stallBooking.findMany({ where: { exhibitionId: { in: exhibitions.map((row) => row.id) } }, select: { paymentId: true } });
    const paymentIds = [...orders.map((order) => order.paymentId), ...stallPayments.map((row) => row.paymentId).filter((id): id is string => Boolean(id))];
    const requests = await prisma.refundRequest.findMany({ where: { paymentId: { in: paymentIds } }, select: { id: true } });
    for (const { id } of requests) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`refund-request%:${id}`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`refund-request%:${id}`}`;
    }
    await prisma.refundRequest.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("platformMoney cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function signup(label: string, userType: "visitor" | "exhibitor" = "visitor") {
  const email = `pm-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `pm:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `PM ${label}`, userType }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id, email };
}

async function newOrganizer(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `pm-${label}`, ts);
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
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, attendeeName: "PM Visitor", attendeeEmail: email, quantity: 1 }),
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
  const { eventId, ticketTypeId } = await newConference(organizer.token, `PM ${label}`);
  const buyer = await buyPaidTicket(eventId, ticketTypeId, label);
  return { organizer, eventId, buyer };
}


test("super admin money screen lists waiting refund requests and a suspended organizer's request can be approved by an admin", async () => {
  const { organizer, buyer } = await setupTicket("admin-approve");
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const created = await (await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "can't make it" })).json() as { request: { id: string } };

  assert.equal((await get(organizer.token, "/api/platform/money/issues")).status, 403, "organizers can't open the money screen");
  const issues = await (await get(admin, "/api/platform/money/issues")).json() as { refundRequests: Array<{ id: string; organizerSuspended: boolean }>; reconciliation: { findings: unknown[] } };
  assert.ok(issues.refundRequests.some((r) => r.id === created.request.id));
  assert.ok(Array.isArray(issues.reconciliation.findings));

  await prisma.organizer.update({ where: { id: organizer.organizerId }, data: { suspended: true } });
  const path = `/api/platform/money/refund-requests/${created.request.id}/decision`;
  assert.equal((await post(buyer.token, path, { decision: "APPROVE", note: "self approve" })).status, 403, "the requester is not an admin");
  assert.equal((await post(admin, path, { decision: "APPROVE" })).status, 400, "a note is required");
  const approved = await post(admin, path, { decision: "APPROVE", note: "Organizer suspended; refund owed" });
  assert.equal(approved.status, 200, await approved.clone().text());
  const refunds = await prisma.refund.findMany({ where: { paymentId: buyer.paymentId } });
  assert.equal(refunds.length, 1);
  assert.equal((await post(admin, path, { decision: "DECLINE", note: "too late now" })).status, 409, "already decided");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.refund_request_approved", entityId: created.request.id } }));
});

test("super admin can refund a paid ticket payment with a reason, once per key", async () => {
  const { organizer, buyer } = await setupTicket("admin-refund");
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const path = `/api/platform/money/payments/${buyer.paymentId}/refund`;

  assert.equal((await post(organizer.token, path, { reasonNote: "organizer tries", idempotencyKey: "k1" })).status, 403);
  const listPath = `/api/platform/money/payments/${buyer.paymentId}/tickets`;
  assert.equal((await get(organizer.token, listPath)).status, 403);
  const listed = await (await get(admin, listPath)).json() as { tickets: { id: string; status: string }[] };
  assert.ok(listed.tickets.some((t) => t.id === buyer.ticket.id && t.status === "ACTIVE"), "the order's tickets are listed for a per-ticket refund");
  assert.equal((await post(admin, path, { reasonNote: "no", idempotencyKey: "k1" })).status, 400, "reason too short");
  const first = await post(admin, path, { reasonNote: "Duplicate purchase confirmed", idempotencyKey: "k1" });
  assert.equal(first.status, 201, await first.clone().text());
  const again = await post(admin, path, { reasonNote: "Duplicate purchase confirmed", idempotencyKey: "k1" });
  assert.ok([200, 201].includes(again.status), await again.clone().text());
  const refunds = await prisma.refund.findMany({ where: { paymentId: buyer.paymentId } });
  assert.equal(refunds.length, 1, "the same key never refunds twice");
  assert.equal(refunds[0].reason, "ADMINISTRATIVE");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.payment_refunded", entityId: buyer.paymentId } }));
});
