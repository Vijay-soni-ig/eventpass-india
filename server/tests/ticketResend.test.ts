import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/** Resending a ticket (holder and organizer) and the organizer fixing a name on it. */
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
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE 'event-tickets-resend:%' AND entity_id IN (SELECT id::text FROM event_tickets WHERE event_id = ANY(${eventIds}::text[])))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE 'event-tickets-resend:%' AND entity_id IN (SELECT id::text FROM event_tickets WHERE event_id = ANY(${eventIds}::text[]))`;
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
  const email = `resend-${label}-${ts}@example.com`;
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
  const organizer = await bootstrapOrganizer(baseUrl, `resend-${label}`, ts);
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


const call = (method: string, token: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, { method, headers: auth(token), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const intentsFor = (ticketId: string) =>
  prisma.$queryRaw<Array<{ event_type: string; payload: { userId?: string; ticketIds?: string[] } }>>`SELECT event_type, payload FROM notification_intents WHERE idempotency_key LIKE 'event-tickets-resend:%' AND entity_id = ${ticketId}`;

test("a holder can resend their own ticket once an hour, and nobody else's", async () => {
  const organizer = await newOrganizer("holder");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "Resend");
  const buyer = await buyPaidTicket(eventId, ticketTypeId, "holder-buyer");
  const other = await signup("holder-other");

  assert.equal((await call("POST", other.token, `/api/event-tickets/${buyer.ticket.id}/resend`)).status, 404, "not someone else's ticket");
  assert.equal((await intentsFor(buyer.ticket.id)).length, 0);

  const first = await call("POST", buyer.token, `/api/event-tickets/${buyer.ticket.id}/resend`);
  assert.equal(first.status, 202, await first.clone().text());
  const intents = await intentsFor(buyer.ticket.id);
  assert.equal(intents.length, 1);
  assert.equal(intents[0].event_type, "EVENT_TICKETS_CONFIRMED");
  assert.equal(intents[0].payload.userId, buyer.userId, "goes to the holder's account, not a typed address");
  assert.deepEqual(intents[0].payload.ticketIds, [buyer.ticket.id]);

  const again = await call("POST", buyer.token, `/api/event-tickets/${buyer.ticket.id}/resend`);
  assert.equal(again.status, 429);
  assert.equal((await intentsFor(buyer.ticket.id)).length, 1, "no second email inside the hour");
});

test("a used or cancelled ticket cannot be resent", async () => {
  const organizer = await newOrganizer("used");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "ResendUsed");
  const buyer = await buyPaidTicket(eventId, ticketTypeId, "used-buyer");
  await prisma.eventTicket.update({ where: { id: buyer.ticket.id }, data: { status: "USED" } });
  assert.equal((await call("POST", buyer.token, `/api/event-tickets/${buyer.ticket.id}/resend`)).status, 409);
  assert.equal((await call("POST", organizer.token, `/api/bookings/visitors/tickets/${buyer.ticket.id}/resend`)).status, 409);
});

test("an organizer can resend and fix a name on their own event's ticket, not another organizer's", async () => {
  const owner = await newOrganizer("org-owner");
  const stranger = await newOrganizer("org-stranger");
  const { eventId, ticketTypeId } = await newConference(owner.token, "ResendOrg");
  const buyer = await buyPaidTicket(eventId, ticketTypeId, "org-buyer");

  assert.equal((await call("POST", stranger.token, `/api/bookings/visitors/tickets/${buyer.ticket.id}/resend`)).status, 404);
  assert.equal((await call("PATCH", stranger.token, `/api/bookings/visitors/tickets/${buyer.ticket.id}/holder`, { attendeeName: "Hacker Name" })).status, 404);
  assert.equal((await call("POST", buyer.token, `/api/bookings/visitors/tickets/${buyer.ticket.id}/resend`)).status, 403, "a visitor is not an organizer");

  const resend = await call("POST", owner.token, `/api/bookings/visitors/tickets/${buyer.ticket.id}/resend`);
  assert.equal(resend.status, 202, await resend.clone().text());
  assert.equal((await intentsFor(buyer.ticket.id)).length, 1);

  const rename = await call("PATCH", owner.token, `/api/bookings/visitors/tickets/${buyer.ticket.id}/holder`, { attendeeName: "Corrected Name" });
  assert.equal(rename.status, 200, await rename.clone().text());
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: buyer.ticket.id } })).attendeeName, "Corrected Name");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "eventTicket.holder_changed", entityId: buyer.ticket.id } }));
  assert.equal((await call("PATCH", owner.token, `/api/bookings/visitors/tickets/${buyer.ticket.id}/holder`, { attendeeName: "x" })).status, 400);
});
