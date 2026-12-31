import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { cleanupOrganizers } from "./helpers/entitlementFixtures";
import { localDay } from "../src/lib/eventDays";
import { buildQrPayload } from "../src/lib/eventTicketIssuance";

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let organizerToken = "";
let organizerUserId = "";
let organizerId = "";
let eventId = "";
let ticketTypeId = "";
const createdUserIds: string[] = [];
const createdExhibitionIds: string[] = [];
const createdEventIds: string[] = [];
const createdOrganizerIds: string[] = [];
const createdReservationIds: string[] = [];
const createdOrderIds: string[] = [];
const createdPaymentIds: string[] = [];
const createdTicketIds: string[] = [];

const auth = (token: string) => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${token}`,
});

async function issueFreeTicket(label: string): Promise<{ id: string; ticketCode: string; qrPayload: string; orderId: string }> {
  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId,
      eventTicketTypeId: ticketTypeId,
      userId: organizerUserId,
      attendeeName: `Check-in ${label}`,
      attendeeEmail: `checkin-${label}-${ts}@example.com`,
      quantity: 1,
      unitPrice: 0,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  createdReservationIds.push(reservation.id);

  const response = await fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: auth(organizerToken),
    body: JSON.stringify({ reservationId: reservation.id }),
  });
  const body = await response.json() as { order?: { id: string; status: string }; payment?: { id: string }; error?: string };
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(body.order?.status, "PAID", JSON.stringify(body));
  assert.ok(body.order?.id);
  assert.ok(body.payment?.id);
  createdOrderIds.push(body.order.id);
  createdPaymentIds.push(body.payment.id);

  const ticket = await prisma.eventTicket.findFirstOrThrow({
    where: { eventTicketOrderId: body.order.id },
    select: { id: true, ticketCode: true, status: true },
  });
  createdTicketIds.push(ticket.id);
  assert.equal(ticket.status, "ACTIVE");
  return {
    ...ticket,
    orderId: body.order.id,
    qrPayload: buildQrPayload(ticket.id, ticket.ticketCode),
  };
}

async function scan(qrPayload: string, scanEventId = eventId, token = organizerToken) {
  const response = await fetch(`${baseUrl}/api/event-ticket-check-ins`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ qrPayload, eventId: scanEventId }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());

  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-multiday-${ts}` },
    body: JSON.stringify({
      email: `event-multiday-owner-${ts}@example.com`,
      password: "TestPassword123!",
      fullName: "Event Check-in Test Owner",
      userType: "exhibitor",
    }),
  });
  assert.equal(signupResponse.status, 201, await signupResponse.clone().text());
  const signup = await signupResponse.json() as { token: string; user: { id: string } };
  organizerToken = signup.token;
  organizerUserId = signup.user.id;
  createdUserIds.push(organizerUserId);

  // Use the supported onboarding path to establish organizer ownership.
  const exhibitionResponse = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: auth(organizerToken),
    body: JSON.stringify({
      name: `Check-in matrix bootstrap ${ts}`,
      status: "draft",
      visibility: "public",
      ticketTypes: [],
      stalls: [],
    }),
  });
  assert.equal(exhibitionResponse.status, 201, await exhibitionResponse.clone().text());
  const exhibitionBody = await exhibitionResponse.json() as { exhibition: { id: string; organizerId: string } };
  createdExhibitionIds.push(exhibitionBody.exhibition.id);
  organizerId = exhibitionBody.exhibition.organizerId;
  createdOrganizerIds.push(organizerId);

  const eventResponse = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(organizerToken),
    body: JSON.stringify({
      eventType: "CONFERENCE",
      title: `Multi-day check-in ${ts}`,
      status: "DRAFT",
      visibility: "public",
      city: "Ahmedabad",
      venue: "Test venue",
    }),
  });
  assert.equal(eventResponse.status, 201, await eventResponse.clone().text());
  const eventBody = await eventResponse.json() as { event: { id: string } };
  eventId = eventBody.event.id;
  createdEventIds.push(eventId);

  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  for (const moduleType of ["TICKETING", "CHECK_IN"] as const) {
    await prisma.eventModuleEnablement.upsert({
      where: { eventId_moduleType: { eventId, moduleType } },
      create: { eventId, moduleType, enabled: true },
      update: { enabled: true },
    });
  }

  const ticketType = await prisma.eventTicketType.create({
    data: { eventId, name: "Free Admission", capacity: 100, maxPerOrder: 5, price: 0, status: "ACTIVE" },
  });
  ticketTypeId = ticketType.id;
});

after(async () => {
  try {
    if (createdTicketIds.length) {
      await prisma.eventTicketCheckIn.deleteMany({ where: { eventTicketId: { in: createdTicketIds } } });
      await prisma.eventTicket.deleteMany({ where: { id: { in: createdTicketIds } } });
    }
    if (createdOrderIds.length) await prisma.eventTicketOrder.deleteMany({ where: { id: { in: createdOrderIds } } });
    if (createdPaymentIds.length) {
      await prisma.refund.deleteMany({ where: { paymentId: { in: createdPaymentIds } } });
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } });
    }
    if (createdReservationIds.length) await prisma.eventTicketReservation.deleteMany({ where: { id: { in: createdReservationIds } } });
    if (ticketTypeId) await prisma.eventTicketType.deleteMany({ where: { id: ticketTypeId } });
    if (createdEventIds.length) await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    if (createdExhibitionIds.length) await prisma.exhibition.deleteMany({ where: { id: { in: createdExhibitionIds } } });
    if (createdOrganizerIds.length) await cleanupOrganizers(createdOrganizerIds);
    if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  } finally {
    await stop();
  }
});


function dateOnly(offsetDays: number): Date {
  const day = new Date(`${localDay(new Date(), "Asia/Kolkata")}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day;
}

async function moveCheckInsToYesterday(ticketId: string) {
  const yesterday = new Date(Date.now() - 36 * 3_600_000);
  await prisma.eventTicketCheckIn.updateMany({ where: { eventTicketId: ticketId }, data: { scannedAt: yesterday } });
}

test("a ticket for a three-day event gets in once per day and stays counted as attended", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(0), endDate: dateOnly(2) } });
  const ticket = await issueFreeTicket("three-day");

  const first = await scan(ticket.qrPayload);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "USED", "USED still means attended, so refunds and reports keep working");

  const again = await scan(ticket.qrPayload);
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.match(String(again.body.error), /today/i);
  assert.equal(await prisma.eventTicketCheckIn.count({ where: { eventTicketId: ticket.id } }), 1);

  await moveCheckInsToYesterday(ticket.id);
  const nextDay = await scan(ticket.qrPayload);
  assert.equal(nextDay.status, 200, JSON.stringify(nextDay.body));
  assert.equal(await prisma.eventTicketCheckIn.count({ where: { eventTicketId: ticket.id } }), 2);
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "USED");
});

test("on the last day a returning ticket still gets in, and after the event it does not", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(-2), endDate: dateOnly(0) } });
  const ticket = await issueFreeTicket("last-day");
  assert.equal((await scan(ticket.qrPayload)).status, 200);
  await moveCheckInsToYesterday(ticket.id);
  const lastDay = await scan(ticket.qrPayload);
  assert.equal(lastDay.status, 200, JSON.stringify(lastDay.body));

  await moveCheckInsToYesterday(ticket.id);
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(-3), endDate: dateOnly(-1) } });
  const afterEnd = await scan(ticket.qrPayload);
  assert.equal(afterEnd.status, 409, JSON.stringify(afterEnd.body));
});

test("two scans of the same ticket at the same moment let exactly one person in", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(0), endDate: dateOnly(2) } });
  const ticket = await issueFreeTicket("race");
  const results = await Promise.all([scan(ticket.qrPayload), scan(ticket.qrPayload)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await prisma.eventTicketCheckIn.count({ where: { eventTicketId: ticket.id } }), 1);
});

test("a one-day event refuses a second scan, as before", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(0), endDate: dateOnly(0) } });
  const ticket = await issueFreeTicket("one-day");
  assert.equal((await scan(ticket.qrPayload)).status, 200);
  await moveCheckInsToYesterday(ticket.id);
  assert.equal((await scan(ticket.qrPayload)).status, 409);
});

test("a ticket bought for another day gets in, and staff are told which day it is for", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(-1), endDate: dateOnly(3) } });
  const today = localDay(new Date(), "Asia/Kolkata");
  const otherDay = new Date(Date.parse(`${today}T00:00:00.000Z`) + 86_400_000);

  const right = await issueFreeTicket("right-day");
  await prisma.eventTicketReservation.updateMany({ where: { orderId: right.orderId }, data: { visitDate: new Date(`${today}T00:00:00.000Z`) } });
  assert.equal((await scan(right.qrPayload)).body.ticketIsForDay, null);

  const early = await issueFreeTicket("other-day");
  const linked = await prisma.eventTicketReservation.updateMany({ where: { orderId: early.orderId }, data: { visitDate: otherDay } });
  assert.equal(linked.count, 1);
  const scanned = await scan(early.qrPayload);
  assert.equal(scanned.status, 200, JSON.stringify(scanned.body));
  assert.equal(scanned.body.ticketIsForDay, otherDay.toISOString().slice(0, 10));
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "EVENT_TICKET_CHECKED_IN", entityId: early.id } });
  assert.equal((audit.metadata as { ticketIsForDay?: string }).ticketIsForDay, otherDay.toISOString().slice(0, 10));
});

test("a ticket bought for one day is good for one day in total, whichever day it is used", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(-1), endDate: dateOnly(3) } });
  for (const [label, day] of [["own-day", dateOnly(-1)], ["later-day", dateOnly(2)]] as const) {
    const ticket = await issueFreeTicket(label);
    await prisma.eventTicketReservation.updateMany({ where: { orderId: ticket.orderId }, data: { visitDate: day } });
    assert.equal((await scan(ticket.qrPayload)).status, 200);
    await moveCheckInsToYesterday(ticket.id);
    const nextDay = await scan(ticket.qrPayload);
    assert.equal(nextDay.status, 409, JSON.stringify(nextDay.body));
    assert.equal(nextDay.body.code, "USED_ON_OTHER_DAY");
    assert.match(String(nextDay.body.error), /good for one day/i);
    assert.equal(await prisma.eventTicketCheckIn.count({ where: { eventTicketId: ticket.id } }), 1);
  }
});

test("nobody gets in before the event's first day, and the ticket stays unused", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(1), endDate: dateOnly(3) } });
  const ticket = await issueFreeTicket("too-early");
  const early = await scan(ticket.qrPayload);
  assert.equal(early.status, 409, JSON.stringify(early.body));
  assert.equal(early.body.code, "EVENT_NOT_STARTED");
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "ACTIVE");

  await prisma.event.update({ where: { id: eventId }, data: { startDate: dateOnly(0) } });
  assert.equal((await scan(ticket.qrPayload)).status, 200);
});

test("an event people still hold tickets for can't be archived, only cancelled or left to end", async () => {
  await issueFreeTicket("archive-guard");
  const archive = () => fetch(`${baseUrl}/api/events/${eventId}`, { method: "DELETE", headers: auth(organizerToken) });

  const refused = await archive();
  assert.equal(refused.status, 409);
  const body = await refused.json() as { error: string; code: string };
  assert.equal(body.code, "EVENT_HAS_HOLDERS");
  assert.match(body.error, /still has \d+ tickets?/);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).archivedAt, null);

  // Once the event is cancelled (everyone told and refunded) it can be put away.
  await prisma.event.update({ where: { id: eventId }, data: { status: "CANCELLED" } });
  assert.equal((await archive()).status, 204);
});
