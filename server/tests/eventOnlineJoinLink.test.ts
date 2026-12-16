import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// The join link of an online or hybrid event: https only, cleared for in-person events,
// never on the public page, and shown only to the holder of a ticket that still counts.
const ts = Date.now();
const LINK = "https://meet.example.com/session-" + ts;
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const eventIds: string[] = [];
let organizerToken: string;
let organizerUserId: string;
let holderToken: string;
let holderUserId: string;
let strangerToken: string;

async function signup(label: string, userType: "visitor" | "exhibitor") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `join-link-${label}` },
    body: JSON.stringify({ email: `joinlink-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `JoinLink ${label}`, userType }),
  }).then((r) => r.json());
  userIds.push(res.user.id);
  return { token: res.token as string, userId: res.user.id as string };
}

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await signup("organizer", "exhibitor");
  organizerToken = organizer.token;
  organizerUserId = organizer.userId;
  const holder = await signup("holder", "visitor");
  holderToken = holder.token;
  holderUserId = holder.userId;
  strangerToken = (await signup("stranger", "visitor")).token;
  const boot = await call(organizerToken, "POST", "/api/exhibitions", { name: `JoinLink bootstrap ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] });
  assert.equal(boot.status, 201, JSON.stringify(boot.body));
});

after(async () => {
  try {
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.exhibition.deleteMany({ where: { ownerId: { in: userIds } } });

    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

async function createEvent(extra: Record<string, unknown>) {
  const res = await call(organizerToken, "POST", "/api/events", { eventType: "CONFERENCE", title: `JoinLink event ${ts}`, status: "DRAFT", visibility: "public", ...extra });
  if (res.body?.event?.id) eventIds.push(res.body.event.id);
  return res;
}

test("organizers set a join link; only an https link is accepted; blank clears it; in person has none", async () => {
  const created = await createEvent({ attendanceMode: "ONLINE", onlineJoinUrl: LINK });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.event.onlineJoinUrl, LINK);
  const id = created.body.event.id as string;

  for (const bad of ["http://meet.example.com/x", "javascript:alert(1)", "not a link", "ftp://files.example.com/x"]) {
    const res = await call(organizerToken, "PATCH", `/api/events/${id}`, { onlineJoinUrl: bad });
    assert.equal(res.status, 400, `${bad} is refused`);
  }
  assert.equal((await call(organizerToken, "GET", `/api/events/${id}`)).body.event.onlineJoinUrl, LINK, "a refused change keeps the link");

  const cleared = await call(organizerToken, "PATCH", `/api/events/${id}`, { onlineJoinUrl: "" });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.event.onlineJoinUrl, null);

  const set = await call(organizerToken, "PATCH", `/api/events/${id}`, { onlineJoinUrl: LINK });
  assert.equal(set.body.event.onlineJoinUrl, LINK);
  const toInPerson = await call(organizerToken, "PATCH", `/api/events/${id}`, { attendanceMode: "IN_PERSON" });
  assert.equal(toInPerson.body.event.onlineJoinUrl, null, "an in-person event drops the link");

  const inPerson = await createEvent({ onlineJoinUrl: LINK });
  assert.equal(inPerson.body.event.onlineJoinUrl, null, "an in-person event is created without one");
});

test("the join link is never on the public page; a holder of a live ticket sees it, others do not", async () => {
  const created = await createEvent({ attendanceMode: "HYBRID", onlineJoinUrl: LINK });
  const id = created.body.event.id as string;
  await prisma.event.update({ where: { id }, data: { status: "PUBLISHED", startDate: new Date(Date.now() + 5 * 86400000), endDate: new Date(Date.now() + 6 * 86400000), venue: "Hall", city: "Pune" } });

  const publicEvent = await call(null, "GET", `/api/public/events/${id}`);
  assert.equal(publicEvent.status, 200, JSON.stringify(publicEvent.body));
  assert.ok(!JSON.stringify(publicEvent.body).includes(LINK), "the public event never carries the link");
  const publicList = await call(null, "GET", `/api/public/events?q=JoinLink`);
  assert.ok(!JSON.stringify(publicList.body).includes(LINK), "the public list never carries the link");

  const type = await prisma.eventTicketType.create({ data: { eventId: id, name: "Join pass", price: 0, currency: "INR", capacity: 5, maxPerOrder: 2, status: "ACTIVE" } });
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId: id, eventTicketTypeId: type.id, userId: holderUserId, attendeeName: "Holder", attendeeEmail: `joinlink-holder-${ts}@example.com`, quantity: 1, unitPrice: 0, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600000) },
  });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
  const order = await prisma.eventTicketOrder.create({
    data: { eventId: id, reservations: { connect: { id: reservation.id } }, userId: holderUserId, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" },
  });
  const ticket = await prisma.eventTicket.create({
    data: { eventId: id, eventTicketOrderId: order.id, eventTicketTypeId: type.id, userId: holderUserId, attendeeName: "Holder", attendeeEmail: `joinlink-holder-${ts}@example.com`, ticketCode: `JL-${ts}`, qrTokenHash: `jl-qr-${ts}`, status: "ACTIVE" },
  });

  const mine = await call(holderToken, "GET", `/api/event-tickets/${ticket.id}`);
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.body.ticket.onlineJoinUrl, LINK);
  const list = await call(holderToken, "GET", "/api/event-tickets/mine");
  assert.ok(!JSON.stringify(list.body).includes(LINK), "the ticket list does not carry the link");

  assert.equal((await call(strangerToken, "GET", `/api/event-tickets/${ticket.id}`)).status, 404, "someone else's ticket is not found");

  await prisma.eventTicket.update({ where: { id: ticket.id }, data: { status: "CANCELLED" } });
  const cancelled = await call(holderToken, "GET", `/api/event-tickets/${ticket.id}`);
  assert.equal(cancelled.body.ticket.onlineJoinUrl, null, "a cancelled ticket gets no link");
  void organizerUserId;
});

test("reserving a ticket does not reveal the join link before it is bought", async () => {
  const created = await createEvent({ attendanceMode: "ONLINE", onlineJoinUrl: LINK });
  const id = created.body.event.id as string;
  await prisma.event.update({ where: { id }, data: { status: "PUBLISHED", startDate: new Date(Date.now() + 5 * 86400000), endDate: new Date(Date.now() + 6 * 86400000) } });
  const type = await prisma.eventTicketType.create({ data: { eventId: id, name: "Paid pass", price: 500, currency: "INR", capacity: 5, maxPerOrder: 2, status: "ACTIVE" } });
  const body = { eventTicketTypeId: type.id, attendeeName: "Stranger", attendeeEmail: `joinlink-stranger-${ts}@example.com`, quantity: 1 };

  const first = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${strangerToken}`, "Idempotency-Key": `jl-${ts}` }, body: JSON.stringify(body),
  });
  const firstText = await first.text();
  assert.equal(first.status, 201, firstText);
  assert.ok(!firstText.includes(LINK), "a new reservation never carries the link");

  const replay = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${strangerToken}`, "Idempotency-Key": `jl-${ts}` }, body: JSON.stringify(body),
  });
  const replayText = await replay.text();
  assert.equal(replay.status, 200, replayText);
  assert.ok(!replayText.includes(LINK), "a replayed reservation never carries the link");
  assert.ok(!(await call(strangerToken, "GET", "/api/event-ticket-reservations/mine").then((r) => JSON.stringify(r.body))).includes(LINK));
});
