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

async function issueFreeTicket(label: string, typeId = ticketTypeId): Promise<{ id: string; ticketCode: string; qrPayload: string; orderId: string }> {
  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId,
      eventTicketTypeId: typeId,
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

async function scan(qrPayload: string, zone?: string, scanEventId = eventId, token = organizerToken) {
  const response = await fetch(`${baseUrl}/api/event-ticket-check-ins`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ qrPayload, eventId: scanEventId, ...(zone ? { zone } : {}) }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());

  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-zones-${ts}` },
    body: JSON.stringify({
      email: `event-zones-owner-${ts}@example.com`,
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
      title: `Zone check-in ${ts}`,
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



let concertTypeId = "";
let passTypeId = "";
let anywhereTypeId = "";

async function ensureTypes() {
  if (concertTypeId) return;
  for (const [name, zones] of [["Concert only", ["Concert hall"]], ["Full pass", ["Concert hall", "Expo ground"]], ["Anywhere", []]] as const) {
    const type = await prisma.eventTicketType.create({
      data: { eventId, name, capacity: 100, maxPerOrder: 5, price: 0, status: "ACTIVE", accessZones: [...zones] },
    });
    if (name === "Concert only") concertTypeId = type.id;
    else if (name === "Full pass") passTypeId = type.id;
    else anywhereTypeId = type.id;
  }
}

const zonesOf = (id: string) => prisma.eventTicketCheckIn.findMany({ where: { eventTicketId: id }, select: { zone: true }, orderBy: { scannedAt: "asc" } });

test("the scanner is offered every zone the event's tickets use", async () => {
  await ensureTypes();
  const response = await fetch(`${baseUrl}/api/event-ticket-check-ins/zones?eventId=${eventId}`, { headers: auth(organizerToken) });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json() as { zones: string[] }).zones, ["Concert hall", "Expo ground"]);
});

test("a scan must name its entrance, and an unknown entrance is refused", async () => {
  await ensureTypes();
  const ticket = await issueFreeTicket("needs-zone", passTypeId);
  const none = await scan(ticket.qrPayload);
  assert.equal(none.status, 400, JSON.stringify(none.body));
  assert.equal(none.body.code, "ZONE_REQUIRED");
  const unknown = await scan(ticket.qrPayload, "Parking");
  assert.equal(unknown.status, 400, JSON.stringify(unknown.body));
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "ACTIVE");
});

test("a concert-only ticket is turned away at the expo and left unused", async () => {
  await ensureTypes();
  const ticket = await issueFreeTicket("concert-only", concertTypeId);
  const wrong = await scan(ticket.qrPayload, "Expo ground");
  assert.equal(wrong.status, 409, JSON.stringify(wrong.body));
  assert.equal(wrong.body.code, "WRONG_ZONE");
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "ACTIVE");
  assert.equal(await prisma.eventTicketCheckIn.count({ where: { eventTicketId: ticket.id } }), 0);
  assert.equal(await prisma.auditLog.count({ where: { action: "EVENT_TICKET_CHECKIN_REJECTED_WRONG_ZONE", entityId: ticket.id } }), 1);

  assert.equal((await scan(ticket.qrPayload, "concert hall")).status, 200);
  const again = await scan(ticket.qrPayload, "Concert hall");
  assert.equal(again.status, 409);
  assert.match(String(again.body.error), /already/i);
  assert.deepEqual(await zonesOf(ticket.id), [{ zone: "Concert hall" }]);
});

test("a full pass gets into each zone once a day", async () => {
  await ensureTypes();
  const ticket = await issueFreeTicket("full-pass", passTypeId);
  assert.equal((await scan(ticket.qrPayload, "Concert hall")).status, 200);
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "USED");
  assert.equal((await scan(ticket.qrPayload, "Expo ground")).status, 200, "second zone, same day");
  assert.equal((await scan(ticket.qrPayload, "Expo ground")).status, 409, "same zone twice in a day");
  assert.deepEqual(await zonesOf(ticket.id), [{ zone: "Concert hall" }, { zone: "Expo ground" }]);
});

test("a ticket with no zone limit works at every entrance, and two scans at once let exactly one in", async () => {
  await ensureTypes();
  const ticket = await issueFreeTicket("anywhere", anywhereTypeId);
  assert.equal((await scan(ticket.qrPayload, "Expo ground")).status, 200);
  assert.equal((await scan(ticket.qrPayload, "Concert hall")).status, 200);
  const racer = await issueFreeTicket("race", passTypeId);
  const results = await Promise.all([scan(racer.qrPayload, "Expo ground"), scan(racer.qrPayload, "Expo ground")]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await prisma.eventTicketCheckIn.count({ where: { eventTicketId: racer.id } }), 1);
});

test("an organizer sets a ticket type's zones through the ticket API, and a long or duplicate list is cleaned", async () => {
  await ensureTypes();
  const response = await fetch(`${baseUrl}/api/organizer/event-tickets/${anywhereTypeId}`, {
    method: "PATCH",
    headers: auth(organizerToken),
    body: JSON.stringify({ accessZones: ["Expo ground", "expo ground", "VIP lounge"] }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual((await prisma.eventTicketType.findUniqueOrThrow({ where: { id: anywhereTypeId } })).accessZones, ["Expo ground", "VIP lounge"]);
  const tooMany = await fetch(`${baseUrl}/api/organizer/event-tickets/${anywhereTypeId}`, {
    method: "PATCH",
    headers: auth(organizerToken),
    body: JSON.stringify({ accessZones: ["a", "b", "c", "d", "e", "f", "g"] }),
  });
  assert.equal(tooMany.status, 400);
});

test("a one-day event with no end date does not let a used ticket back in on a later day", async () => {
  await ensureTypes();
  const ticket = await issueFreeTicket("one-day-no-end", passTypeId);
  assert.equal((await scan(ticket.qrPayload, "Concert hall")).status, 200);
  const original = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { startDate: true, endDate: true } });
  try {
    await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date(Date.now() - 3 * 86_400_000), endDate: null } });
    assert.equal((await scan(ticket.qrPayload, "Expo ground")).status, 409, "the event ended on its start day");
  } finally {
    await prisma.event.update({ where: { id: eventId }, data: original });
  }
});
