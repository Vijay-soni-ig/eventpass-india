import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { cleanupOrganizers } from "./helpers/entitlementFixtures";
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

before(async () => {
  ({ baseUrl, stop } = await startTestServer());

  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-lowstock-${ts}` },
    body: JSON.stringify({
      email: `event-lowstock-owner-${ts}@example.com`,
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
      title: `Low stock ${ts}`,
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




type PublicTicket = { id: string; remaining: number; soldOut: boolean; lowStock: boolean; lowStockPercent?: number };

async function publicTicket(id: string): Promise<PublicTicket> {
  const response = await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`);
  assert.equal(response.status, 200);
  const body = await response.json() as { ticketTypes: PublicTicket[] };
  const found = body.ticketTypes.find((candidate) => candidate.id === id);
  assert.ok(found, "ticket type is public");
  return found;
}

async function createType(name: string, capacity: number, extra: Record<string, unknown> = {}) {
  const response = await fetch(`${baseUrl}/api/organizer/event-tickets`, {
    method: "POST",
    headers: auth(organizerToken),
    body: JSON.stringify({ eventId, name, price: 0, capacity, maxPerOrder: 2, ...extra }),
  });
  const body = await response.json() as { ticket?: { id: string; lowStockPercent: number } };
  return { status: response.status, body };
}

test("a new ticket type shows Filling fast at 20 percent left unless the organizer says otherwise", async () => {
  const made = await createType("Default threshold", 10);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.ticket?.lowStockPercent, 20);
  const id = made.body.ticket!.id;
  assert.equal((await publicTicket(id)).lowStock, false, "nothing sold yet");
  for (let i = 0; i < 7; i += 1) await issueFreeTicket(`def-${i}`, id);
  assert.equal((await publicTicket(id)).lowStock, false, "3 of 10 left is more than 20 percent");
  await issueFreeTicket("def-7", id);
  const nearly = await publicTicket(id);
  assert.equal(nearly.remaining, 2);
  assert.equal(nearly.lowStock, true, "2 of 10 left is 20 percent");
  assert.equal(nearly.lowStockPercent, undefined, "the percent itself is not shown to visitors");
  await issueFreeTicket("def-8", id);
  await issueFreeTicket("def-9", id);
  const gone = await publicTicket(id);
  assert.equal(gone.soldOut, true);
  assert.equal(gone.lowStock, false, "a sold out ticket is not Filling fast");
});

test("the organizer's own threshold decides, and 0 switches the label off", async () => {
  const custom = await createType("Custom threshold", 5, { lowStockPercent: 40 });
  assert.equal(custom.status, 201, JSON.stringify(custom.body));
  assert.equal(custom.body.ticket?.lowStockPercent, 40);
  const customId = custom.body.ticket!.id;
  for (let i = 0; i < 2; i += 1) await issueFreeTicket(`cus-${i}`, customId);
  assert.equal((await publicTicket(customId)).lowStock, false, "3 of 5 left is above 40 percent");
  await issueFreeTicket("cus-2", customId);
  assert.equal((await publicTicket(customId)).lowStock, true, "2 of 5 left is 40 percent");

  const off = await createType("Never shown", 5, { lowStockPercent: 0 });
  assert.equal(off.status, 201, JSON.stringify(off.body));
  const offId = off.body.ticket!.id;
  for (let i = 0; i < 4; i += 1) await issueFreeTicket(`off-${i}`, offId);
  const last = await publicTicket(offId);
  assert.equal(last.remaining, 1);
  assert.equal(last.lowStock, false, "0 means never");

  // Changing it later takes effect straight away.
  const patched = await fetch(`${baseUrl}/api/organizer/event-tickets/${offId}`, { method: "PATCH", headers: auth(organizerToken), body: JSON.stringify({ lowStockPercent: 20 }) });
  assert.equal(patched.status, 200, await patched.clone().text());
  assert.equal((await publicTicket(offId)).lowStock, true);
  // A patch that leaves the field out keeps it.
  const renamed = await fetch(`${baseUrl}/api/organizer/event-tickets/${offId}`, { method: "PATCH", headers: auth(organizerToken), body: JSON.stringify({ name: "Never shown renamed" }) });
  assert.equal(renamed.status, 200);
  assert.equal((await prisma.eventTicketType.findUniqueOrThrow({ where: { id: offId } })).lowStockPercent, 20);
});

test("a threshold above 50, below 0 or not a whole number is refused", async () => {
  for (const value of [51, -1, 12.5, "20"]) {
    const refused = await createType(`Bad ${String(value)}`, 5, { lowStockPercent: value });
    assert.equal(refused.status, 400, `lowStockPercent ${String(value)} should be refused`);
  }
});

test("another organizer cannot change the threshold", async () => {
  const mine = await createType("Mine only", 5);
  const id = mine.body.ticket!.id;
  const outsiderSignup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-lowstock-out-${ts}` },
    body: JSON.stringify({ email: `event-lowstock-out-${ts}@example.com`, password: "TestPassword123!", fullName: "Outsider", userType: "organizer" }),
  });
  assert.equal(outsiderSignup.status, 201, await outsiderSignup.clone().text());
  const outsider = await outsiderSignup.json() as { token: string; user: { id: string } };
  createdUserIds.push(outsider.user.id);
  const response = await fetch(`${baseUrl}/api/organizer/event-tickets/${id}`, { method: "PATCH", headers: auth(outsider.token), body: JSON.stringify({ lowStockPercent: 0 }) });
  assert.ok([403, 404].includes(response.status), `got ${response.status}`);
  assert.equal((await prisma.eventTicketType.findUniqueOrThrow({ where: { id } })).lowStockPercent, 20);
});
