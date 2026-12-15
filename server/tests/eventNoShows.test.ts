import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { ticketNoShows } from "../src/routes/organizerEventAnalytics";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/** No-show numbers on event analytics: only once the event is over. */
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


const get = (token: string, path: string) => fetch(`${baseUrl}${path}`, { headers: auth(token) });

test("no-shows are only counted once the event is over", () => {
  const now = Date.UTC(2027, 2, 10);
  assert.equal(ticketNoShows(7, null, now), null);
  assert.equal(ticketNoShows(7, new Date(Date.UTC(2027, 2, 10)), now), null, "the last day is still on");
  assert.equal(ticketNoShows(7, new Date(Date.UTC(2027, 2, 12)), now), null, "upcoming");
  assert.equal(ticketNoShows(7, new Date(Date.UTC(2027, 2, 8)), now), 7, "ended two days ago");
  assert.equal(ticketNoShows(0, new Date(Date.UTC(2027, 2, 8)), now), 0);
});

test("analytics shows no-shows for an ended event and hides them for a live one", async () => {
  const organizer = await newOrganizer("noshow");
  const { eventId, ticketTypeId } = await newConference(organizer.token, "NoShow");
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId, moduleType: "ANALYTICS" } },
    create: { eventId, moduleType: "ANALYTICS", enabled: true },
    update: { enabled: true },
  });
  const a = await buyPaidTicket(eventId, ticketTypeId, "noshow-a");
  await buyPaidTicket(eventId, ticketTypeId, "noshow-b");
  await prisma.eventTicket.update({ where: { id: a.ticket.id }, data: { status: "USED" } });

  const live = await get(organizer.token, `/api/organizer/event-analytics/${eventId}`);
  assert.equal(live.status, 200, await live.clone().text());
  assert.equal(((await live.json()) as { tickets: { noShows: number | null } }).tickets.noShows, null);

  await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date("2020-01-01"), endDate: new Date("2020-01-02") } });
  const over = await get(organizer.token, `/api/organizer/event-analytics/${eventId}`);
  const body = (await over.json()) as { tickets: { noShows: number | null; used: number } };
  assert.equal(body.tickets.noShows, 1, "one ticket was used, one never was");
  assert.equal(body.tickets.used, 1);
});
