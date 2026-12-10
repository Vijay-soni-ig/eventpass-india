import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const organizerIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.organizerMembership.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("ticket holder cleanup failed", error);
  } finally {
    await stop();
  }
});

async function signup(label: string, userType: "visitor" | "organizer") {
  const email = `holder-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `holder-${label}-${ts}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Holder ${label}`, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string };
}

/** A published free event with two tickets bought in one order by `buyer`. */
async function twoTicketOrder(buyer: { id: string; token: string }) {
  const organizer = await signup(`organizer-${buyer.id.slice(0, 8)}`, "organizer");
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  organizerIds.push(membership.organizerId);
  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId, ownerId: organizer.id, title: `Holder test ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
      startDate: new Date(Date.now() + 7 * 86_400_000), endDate: new Date(Date.now() + 8 * 86_400_000),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "CHECK_IN", enabled: true }] },
    },
  });
  eventIds.push(event.id);
  const type = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Pass", price: 0, currency: "INR", capacity: 50, maxPerOrder: 5, status: "ACTIVE" } });
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId: event.id, eventTicketTypeId: type.id, userId: buyer.id, attendeeName: "Holder buyer", attendeeEmail: `holder-buyer-${ts}@example.com`, quantity: 2, unitPrice: 0, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600_000) },
  });
  const res = await fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${buyer.token}` },
    body: JSON.stringify({ reservationId: reservation.id }),
  });
  assert.equal(res.status, 201, await res.clone().text());
  const tickets = await prisma.eventTicket.findMany({ where: { eventId: event.id }, orderBy: { id: "asc" } });
  assert.equal(tickets.length, 2);
  return { eventId: event.id, tickets, organizer };
}

const rename = (token: string, ticketId: string, body: unknown) =>
  fetch(`${baseUrl}/api/event-tickets/${ticketId}/holder`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

test("a buyer names the guest a ticket is for; only that ticket changes and it is audited", async () => {
  const buyer = await signup("buyer", "visitor");
  const { tickets } = await twoTicketOrder(buyer);
  const [first, second] = tickets;
  assert.equal(first.attendeeName, "Holder buyer");

  const res = await rename(buyer.token, first.id, { attendeeName: "Asha Guest", attendeeEmail: "Asha.Guest@Example.com" });
  assert.equal(res.status, 200, await res.clone().text());
  const after = await prisma.eventTicket.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(after.attendeeName, "Asha Guest");
  assert.equal(after.attendeeEmail, "asha.guest@example.com");
  assert.equal(after.ticketCode, first.ticketCode, "the code and QR stay the same");
  assert.equal(after.qrTokenHash, first.qrTokenHash);
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: second.id } })).attendeeName, "Holder buyer", "the other ticket keeps its name");
  assert.equal(await prisma.auditLog.count({ where: { entityId: first.id, action: "eventTicket.holder_changed" } }), 1);

  // A name alone keeps the email.
  assert.equal((await rename(buyer.token, first.id, { attendeeName: "Asha G." })).status, 200);
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: first.id } })).attendeeEmail, "asha.guest@example.com");

  assert.equal((await rename(buyer.token, first.id, { attendeeName: "A" })).status, 400);
  assert.equal((await rename(buyer.token, first.id, { attendeeName: "Asha", attendeeEmail: "nope" })).status, 400);
});

test("nobody else can rename the ticket, and a used ticket cannot be renamed", async () => {
  const buyer = await signup("owner2", "visitor");
  const stranger = await signup("stranger", "visitor");
  const { tickets } = await twoTicketOrder(buyer);

  assert.equal((await rename(stranger.token, tickets[0].id, { attendeeName: "Not Mine" })).status, 404);
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: tickets[0].id } })).attendeeName, "Holder buyer");

  await prisma.eventTicket.update({ where: { id: tickets[1].id }, data: { status: "USED", checkedInAt: new Date() } });
  assert.equal((await rename(buyer.token, tickets[1].id, { attendeeName: "Too Late" })).status, 409);

  const unauthenticated = await fetch(`${baseUrl}/api/event-tickets/${tickets[0].id}/holder`, { method: "PATCH" });
  assert.equal(unauthenticated.status, 401);
});
