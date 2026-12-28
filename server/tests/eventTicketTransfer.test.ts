import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { buildQrPayload, getEventTicketByQrPayload } from "../src/lib/eventTicketIssuance";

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
    console.error("ticket transfer cleanup failed", error);
  } finally {
    await stop();
  }
});

async function signup(label: string, userType: "visitor" | "organizer") {
  const email = `xfer-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `xfer-${label}-${ts}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Holder ${label}`, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string, email };
}

/** A published free event with two tickets bought in one order by `buyer`. */
async function twoTicketOrder(buyer: { id: string; token: string }) {
  const organizer = await signup(`organizer-${buyer.id.slice(0, 8)}`, "organizer");
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  organizerIds.push(membership.organizerId);
  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId, ownerId: organizer.id, title: `Transfer test ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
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

const transfer = (token: string, ticketId: string, email: string) =>
  fetch(`${baseUrl}/api/event-tickets/${ticketId}/transfer`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ email }),
  });

const confirmEmail = (id: string) => prisma.user.update({ where: { id }, data: { emailVerifiedAt: new Date() } });

test("a holder gives a ticket to another account: it moves, the old QR stops working, and it is recorded", async () => {
  const buyer = await signup("buyer", "visitor");
  const friend = await signup("friend", "visitor");
  const { tickets } = await twoTicketOrder(buyer);
  const [first, second] = tickets;

  const res = await transfer(buyer.token, first.id, friend.email.toUpperCase());
  assert.equal(res.status, 200, await res.clone().text());
  const moved = await prisma.eventTicket.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(moved.userId, friend.id);
  assert.equal(moved.attendeeEmail, friend.email);
  assert.notEqual(moved.ticketCode, first.ticketCode, "a new code");
  assert.notEqual(moved.qrTokenHash, first.qrTokenHash, "a new QR");
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: second.id } })).userId, buyer.id, "the other ticket stays");

  const old = buildQrPayload(first.id, first.ticketCode);
  assert.equal(await getEventTicketByQrPayload(old), null, "the giver's QR no longer scans");
  assert.ok(await getEventTicketByQrPayload(buildQrPayload(moved.id, moved.ticketCode)), "the new QR scans");

  assert.equal(await prisma.eventTicketTransfer.count({ where: { eventTicketId: first.id, fromUserId: buyer.id, toUserId: friend.id } }), 1);
  assert.equal(await prisma.auditLog.count({ where: { entityId: first.id, action: "eventTicket.transferred" } }), 1);
  assert.equal(await prisma.notificationIntent.count({ where: { entity_id: first.id, event_type: "EVENT_TICKET_RECEIVED" } }), 1);

  // It is gone from the giver's list and in the friend's.
  const mineOf = async (token: string) => ((await (await fetch(`${baseUrl}/api/event-tickets/mine`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { tickets: Array<{ id: string }> }).tickets.map((t) => t.id);
  assert.ok(!(await mineOf(buyer.token)).includes(first.id));
  assert.ok(!(await mineOf(friend.token)).includes(first.id), "not before the friend has confirmed the address");
  assert.equal((await transfer(friend.token, first.id, buyer.email)).status, 403);
  await confirmEmail(friend.id);
  assert.ok((await mineOf(friend.token)).includes(first.id));

  // The giver can no longer move it again.
  assert.equal((await transfer(buyer.token, first.id, friend.email)).status, 404);
});

test("a transfer needs an existing account, someone else, an unused ticket and stays within the limit", async () => {
  const buyer = await signup("buyer2", "visitor");
  const friend = await signup("friend2", "visitor");
  const { tickets } = await twoTicketOrder(buyer);

  assert.equal((await transfer(buyer.token, tickets[0].id, `nobody-${ts}@example.com`)).status, 404, "no account");
  assert.equal((await transfer(buyer.token, tickets[0].id, buyer.email)).status, 400, "not to yourself");
  assert.equal((await transfer(buyer.token, tickets[0].id, "not-an-email")).status, 400);
  assert.equal((await transfer(friend.token, tickets[0].id, buyer.email)).status, 404, "not your ticket");
  assert.equal((await fetch(`${baseUrl}/api/event-tickets/${tickets[0].id}/transfer`, { method: "POST" })).status, 401);

  await prisma.eventTicket.update({ where: { id: tickets[1].id }, data: { status: "USED", checkedInAt: new Date() } });
  assert.equal((await transfer(buyer.token, tickets[1].id, friend.email)).status, 409, "used");

  // Passed back and forth up to the limit, then it stops.
  await confirmEmail(friend.id);
  let holder = buyer;
  let other = friend;
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await transfer(holder.token, tickets[0].id, other.email)).status, 200);
    [holder, other] = [other, holder];
  }
  assert.equal((await transfer(holder.token, tickets[0].id, other.email)).status, 409, "limit reached");
});
