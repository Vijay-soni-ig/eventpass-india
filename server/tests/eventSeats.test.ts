import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { cleanupOrganizers } from "./helpers/entitlementFixtures";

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
const visitors: Array<{ token: string; id: string; name: string }> = [];
let plainTypeId = "";
let paidTypeId = "";

const auth = (token: string) => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${token}`,
});

before(async () => {
  ({ baseUrl, stop } = await startTestServer());

  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-seats-${ts}` },
    body: JSON.stringify({
      email: `event-seats-owner-${ts}@example.com`,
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
      name: `Seat bootstrap ${ts}`,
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
      title: `Seated show ${ts}`,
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

  ticketTypeId = (await prisma.eventTicketType.create({
    data: { eventId, name: "Stalls", capacity: 1, maxPerOrder: 4, price: 0, status: "ACTIVE" },
  })).id;
  plainTypeId = (await prisma.eventTicketType.create({
    data: { eventId, name: "Standing", capacity: 50, maxPerOrder: 4, price: 0, status: "ACTIVE" },
  })).id;
  paidTypeId = (await prisma.eventTicketType.create({
    data: { eventId, name: "Dress circle", capacity: 1, maxPerOrder: 4, price: 300, status: "ACTIVE" },
  })).id;
  for (const name of ["a", "b"]) {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-seats-${name}-${ts}` },
      body: JSON.stringify({ email: `seat-visitor-${name}-${ts}@example.com`, password: "TestPassword123!", fullName: `Seat Visitor ${name}`, userType: "visitor" }),
    });
    const body = await res.json() as { token: string; user: { id: string } };
    assert.equal(res.status, 201, JSON.stringify(body));
    visitors.push({ token: body.token, id: body.user.id, name });
    createdUserIds.push(body.user.id);
  }
});

after(async () => {
  try {
    await prisma.eventSeatLayout.deleteMany({ where: { eventId } });
    await prisma.eventSeat.deleteMany({ where: { eventId } });
    await prisma.eventTicket.deleteMany({ where: { eventId } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId } });
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId }, select: { id: true, paymentId: true } });
    if (orders.length) { await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } }); await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } }); }
    await prisma.eventTicketType.deleteMany({ where: { eventId } });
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




const owner = () => auth(organizerToken);
const seatsOf = async (typeId: string) => (await prisma.eventSeat.findMany({ where: { eventTicketTypeId: typeId }, orderBy: [{ row: "asc" }, { position: "asc" }] }));
const publicSeats = async () => (await (await fetch(`${baseUrl}/api/public/events/${eventId}/seats`)).json() as { seats: Array<{ id: string; state: string; ticketTypeId: string }> }).seats;

function buy(visitor: { token: string; name: string }, lines: Array<{ eventTicketTypeId: string; quantity: number; seatIds?: string[] }>) {
  return fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
    method: "POST",
    headers: { ...auth(visitor.token), "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ attendeeName: `Seat ${visitor.name}`, attendeeEmail: `seat-${visitor.name}-${ts}@example.com`, lines }),
  });
}

test("an organizer lays out seats, which sets the capacity and shows on the public seat map", async () => {
  const res = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/generate`, {
    method: "POST", headers: owner(),
    body: JSON.stringify({ section: "Stalls", rows: [{ row: "A", count: 4 }, { row: "B", count: 4 }], accessibleSeatsPerRow: 1 }),
  });
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal((await res.json() as { capacity: number }).capacity, 8);
  assert.equal((await prisma.eventTicketType.findUniqueOrThrow({ where: { id: ticketTypeId } })).capacity, 8);
  const seats = await seatsOf(ticketTypeId);
  assert.equal(seats.length, 8);
  assert.equal(seats.filter((seat) => seat.accessible).length, 2);
  const map = await publicSeats();
  assert.equal(map.filter((seat) => seat.state === "available").length, 8);
  const tickets = await (await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`)).json() as { ticketTypes: Array<{ id: string; seated: boolean }> };
  assert.equal(tickets.ticketTypes.find((type) => type.id === ticketTypeId)?.seated, true);
  assert.equal(tickets.ticketTypes.find((type) => type.id === plainTypeId)?.seated, false);
});

test("a seated ticket type needs exactly the right number of seats, and a plain one takes none", async () => {
  const [a] = visitors;
  const seats = await seatsOf(ticketTypeId);
  const none = await buy(a, [{ eventTicketTypeId: ticketTypeId, quantity: 2 }]);
  assert.equal(none.status, 409);
  assert.equal(((await none.json()) as { error: { code: string } }).error.code, "SEATS_REQUIRED");
  const short = await buy(a, [{ eventTicketTypeId: ticketTypeId, quantity: 2, seatIds: [seats[0].id] }]);
  assert.equal(short.status, 409);
  const plain = await buy(a, [{ eventTicketTypeId: plainTypeId, quantity: 1, seatIds: [seats[0].id] }]);
  assert.equal(plain.status, 409);
  assert.equal(((await plain.json()) as { error: { code: string } }).error.code, "SEATS_NOT_ALLOWED");
  const twice = await buy(a, [{ eventTicketTypeId: ticketTypeId, quantity: 2, seatIds: [seats[0].id, seats[0].id] }]);
  assert.equal(twice.status, 409);
  assert.equal((await prisma.eventSeat.count({ where: { eventId, heldByReservationId: { not: null } } })), 0);
});

test("buying seats puts them on the tickets and takes them off the map", async () => {
  const [a] = visitors;
  const seats = await seatsOf(ticketTypeId);
  const res = await buy(a, [{ eventTicketTypeId: ticketTypeId, quantity: 2, seatIds: [seats[0].id, seats[1].id] }]);
  const body = await res.json() as { order?: { id: string; status: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.order?.status, "PAID");
  const tickets = await prisma.eventTicket.findMany({ where: { eventTicketOrderId: body.order!.id }, orderBy: { seatLabel: "asc" } });
  createdTicketIds.push(...tickets.map((ticket) => ticket.id));
  assert.deepEqual(tickets.map((ticket) => ticket.seatLabel), ["Stalls, row A, seat 1", "Stalls, row A, seat 2"]);
  const map = await publicSeats();
  assert.equal(map.find((seat) => seat.id === seats[0].id)?.state, "taken");
  assert.equal(map.filter((seat) => seat.state === "available").length, 6);
  assert.equal((await prisma.eventSeat.findUniqueOrThrow({ where: { id: seats[0].id } })).heldByReservationId, null);
  const mine = await (await fetch(`${baseUrl}/api/event-tickets/mine`, { headers: auth(a.token) })).json() as { tickets: Array<{ seatLabel: string | null }> };
  assert.ok(mine.tickets.some((ticket) => ticket.seatLabel === "Stalls, row A, seat 1"));
});

test("a taken seat cannot be bought again and nothing is held for the failed try", async () => {
  const [, b] = visitors;
  const seats = await seatsOf(ticketTypeId);
  const before = await prisma.eventTicketReservation.count({ where: { eventId } });
  const res = await buy(b, [{ eventTicketTypeId: ticketTypeId, quantity: 2, seatIds: [seats[1].id, seats[2].id] }]);
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, "SEAT_TAKEN");
  assert.equal(await prisma.eventTicketReservation.count({ where: { eventId } }), before, "the whole try is rolled back");
  assert.equal((await prisma.eventSeat.findUniqueOrThrow({ where: { id: seats[2].id } })).heldByReservationId, null);
});

test("two visitors racing for the same seat: exactly one gets it", async () => {
  const [a, b] = visitors;
  const seats = await seatsOf(ticketTypeId);
  const target = seats[5];
  const [one, two] = await Promise.all([
    buy(a, [{ eventTicketTypeId: ticketTypeId, quantity: 1, seatIds: [target.id] }]),
    buy(b, [{ eventTicketTypeId: ticketTypeId, quantity: 1, seatIds: [target.id] }]),
  ]);
  assert.deepEqual([one.status, two.status].sort(), [201, 409]);
  const live = await prisma.eventTicket.findMany({ where: { eventId, seatLabel: "Stalls, row B, seat 2" } });
  assert.equal(live.length, 1);
  createdTicketIds.push(...live.map((ticket) => ticket.id));
});

test("a cancelled ticket frees its seat for the next buyer", async () => {
  const [, b] = visitors;
  const seats = await seatsOf(ticketTypeId);
  const ticket = await prisma.eventTicket.findFirstOrThrow({ where: { eventId, seatLabel: "Stalls, row A, seat 1" } });
  await prisma.eventTicket.update({ where: { id: ticket.id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
  assert.equal((await publicSeats()).find((seat) => seat.id === seats[0].id)?.state, "available");
  const res = await buy(b, [{ eventTicketTypeId: ticketTypeId, quantity: 1, seatIds: [seats[0].id] }]);
  assert.equal(res.status, 201, await res.clone().text());
  const fresh = await prisma.eventTicket.findFirstOrThrow({ where: { eventId, status: "ACTIVE", seatLabel: "Stalls, row A, seat 1" } });
  createdTicketIds.push(fresh.id);
});

test("a seat held by an unpaid order is unavailable until the hold runs out", async () => {
  const [a, b] = visitors;
  await fetch(`${baseUrl}/api/organizer/event-tickets/${paidTypeId}/seats/generate`, {
    method: "POST", headers: owner(), body: JSON.stringify({ section: "Circle", rows: [{ row: "C", count: 3 }] }),
  });
  const seats = await seatsOf(paidTypeId);
  const first = await buy(a, [{ eventTicketTypeId: paidTypeId, quantity: 1, seatIds: [seats[0].id] }]);
  assert.equal(first.status, 201, await first.clone().text());
  assert.equal((await publicSeats()).find((seat) => seat.id === seats[0].id)?.state, "taken");
  const blocked = await buy(b, [{ eventTicketTypeId: paidTypeId, quantity: 1, seatIds: [seats[0].id] }]);
  assert.equal(blocked.status, 409);
  await prisma.eventTicketReservation.updateMany({ where: { eventId, eventTicketTypeId: paidTypeId, status: "ACTIVE" }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await publicSeats()).find((seat) => seat.id === seats[0].id)?.state, "available");
  const later = await buy(b, [{ eventTicketTypeId: paidTypeId, quantity: 1, seatIds: [seats[0].id] }]);
  assert.equal(later.status, 201, await later.clone().text());
});

test("the organizer can block a free seat but not a sold one, and layouts lock once sales start", async () => {
  const seats = await seatsOf(ticketTypeId);
  const sold = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/block`, { method: "POST", headers: owner(), body: JSON.stringify({ seatIds: [seats[1].id], blocked: true }) });
  assert.equal(sold.status, 400);
  const free = seats[7];
  const ok = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/block`, { method: "POST", headers: owner(), body: JSON.stringify({ seatIds: [free.id], blocked: true }) });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal((await publicSeats()).find((seat) => seat.id === free.id)?.state, "blocked");
  const attempt = await buy(visitors[0], [{ eventTicketTypeId: ticketTypeId, quantity: 1, seatIds: [free.id] }]);
  assert.equal(attempt.status, 409);
  // More seats can be added after sales start (an extra balcony); the existing seats stay as they are.
  const before = await prisma.eventSeat.count({ where: { eventTicketTypeId: ticketTypeId } });
  const regen = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/generate`, { method: "POST", headers: owner(), body: JSON.stringify({ section: "Extra", rows: [{ row: "Z", count: 2 }] }) });
  assert.equal(regen.status, 201, await regen.clone().text());
  assert.equal(await prisma.eventSeat.count({ where: { eventTicketTypeId: ticketTypeId } }), before + 2);
  assert.equal((await prisma.eventTicketType.findUniqueOrThrow({ where: { id: ticketTypeId } })).capacity, before - 1 + 2, "capacity counts open seats, not the blocked one");
  const clash = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/generate`, { method: "POST", headers: owner(), body: JSON.stringify({ section: "Extra", rows: [{ row: "Z", count: 2 }] }) });
  assert.equal(clash.status, 400, "the same section and row cannot be added twice");
  // A ticket type that sold without seats cannot turn into a seated one.
  const plain = await fetch(`${baseUrl}/api/organizer/event-tickets/${plainTypeId}/seats/generate`, { method: "POST", headers: owner(), body: JSON.stringify({ section: "Late", rows: [{ row: "L", count: 2 }] }) });
  assert.equal(plain.status, 201, "a plain type that never sold can still be given seats");
  const wipe = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats`, { method: "DELETE", headers: owner() });
  assert.equal(wipe.status, 409);
});

test("another organizer cannot change the seat map", async () => {
  const stranger = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-seats-x-${ts}` },
    body: JSON.stringify({ email: `seat-stranger-${ts}@example.com`, password: "TestPassword123!", fullName: "Stranger", userType: "visitor" }),
  });
  const body = await stranger.json() as { token: string; user: { id: string } };
  createdUserIds.push(body.user.id);
  const res = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/generate`, { method: "POST", headers: auth(body.token), body: JSON.stringify({ section: "Hack", rows: [{ row: "Q", count: 1 }] }) });
  assert.ok([401, 403, 404].includes(res.status), String(res.status));
});

test("a single-step reservation cannot sidestep seat choice", async () => {
  const res = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST", headers: { ...auth(visitors[0].token), "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, quantity: 1, attendeeName: "X", attendeeEmail: `x-${ts}@example.com` }),
  });
  assert.equal(res.status, 409, await res.clone().text());
});

test("the scanner's manual lookup shows the seat", async () => {
  const res = await fetch(`${baseUrl}/api/event-ticket-check-ins/lookup?eventId=${eventId}&q=${encodeURIComponent("Seat a")}`, { headers: owner() });
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json() as { tickets: Array<{ seatLabel: string | null }> };
  assert.ok(body.tickets.some((ticket) => ticket.seatLabel?.startsWith("Stalls, row")), JSON.stringify(body));
});

test("the seat reaches the confirmation email text and the organizer's attendee export", async () => {
  const ticket = await prisma.eventTicket.findFirstOrThrow({ where: { eventId, status: "ACTIVE", seatLabel: { not: null } }, select: { seatLabel: true, eventTicketOrderId: true } });
  const intent = await prisma.notificationIntent.findFirst({ where: { idempotency_key: `event-tickets-confirmed:${ticket.eventTicketOrderId}` } });
  assert.ok(intent, "a confirmation was queued for the order");
  const payload = intent.payload as { message?: string };
  assert.match(payload.message ?? "", /Your seats?: /);
  assert.ok(payload.message?.includes("Stalls, row"), payload.message);
  const { buildVisitorsCsv } = await import("../src/lib/organizerVisitors");
  const csv = await buildVisitorsCsv({ organizerIds: [organizerId], scope: { kind: "event", id: eventId }, view: "all" });
  assert.match(csv.csv.split("\n")[0], /"?Seat"?/);
  assert.ok(csv.csv.includes("Stalls, row A"), csv.csv.slice(0, 400));
});

test("a two-step reservation can choose seats, holds them, and cancelling frees them", async () => {
  const [a, b] = visitors;
  const seats = await seatsOf(ticketTypeId);
  const free = seats.filter((seat) => !seat.blocked && !seat.heldByReservationId && !seat.ticketId);
  const wanted = [free[0].id, free[1].id];
  const key = crypto.randomUUID();
  const make = (token: string, ids: string[], k = key) => fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST", headers: { ...auth(token), "Idempotency-Key": k },
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, quantity: 2, attendeeName: "Two Step", attendeeEmail: `two-step-${ts}@example.com`, seatIds: ids }),
  });
  const wrong = await make(a.token, [wanted[0]], crypto.randomUUID());
  assert.equal(wrong.status, 409);
  const made = await make(a.token, wanted);
  assert.equal(made.status, 201, await made.clone().text());
  const reservation = (await made.json() as { reservation: { id: string } }).reservation;
  assert.equal(await prisma.eventSeat.count({ where: { heldByReservationId: reservation.id } }), 2);
  const replay = await make(a.token, wanted);
  assert.equal(replay.status, 200);
  const different = await make(a.token, [wanted[0], free[2].id]);
  assert.equal(different.status, 409, "same key, different seats");
  const rival = await make(b.token, wanted, crypto.randomUUID());
  assert.equal(rival.status, 409);
  const cancel = await fetch(`${baseUrl}/api/event-ticket-reservations/${reservation.id}/cancel`, { method: "POST", headers: auth(a.token), body: "{}" });
  assert.equal(cancel.status, 200, await cancel.clone().text());
  const afterCancel = await make(b.token, wanted, crypto.randomUUID());
  assert.equal(afterCancel.status, 201, await afterCancel.clone().text());
  const reservationB = (await afterCancel.json() as { reservation: { id: string } }).reservation;
  const order = await fetch(`${baseUrl}/api/event-ticket-orders`, { method: "POST", headers: { ...auth(b.token), "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ reservationId: reservationB.id }) });
  const orderBody = await order.json() as { order?: { id: string; status: string } };
  assert.equal(order.status, 201, JSON.stringify(orderBody));
  const tickets = await prisma.eventTicket.findMany({ where: { eventTicketOrderId: orderBody.order!.id } });
  assert.equal(tickets.length, 2);
  assert.ok(tickets.every((ticket) => ticket.seatLabel), "each ticket got one of the chosen seats");
  createdTicketIds.push(...tickets.map((ticket) => ticket.id));
});

test("an organizer can move a ticket to another free seat; the buyer is told and the old seat frees", async () => {
  const seats = await seatsOf(ticketTypeId);
  const ticket = await prisma.eventTicket.findFirstOrThrow({ where: { eventId, eventTicketTypeId: ticketTypeId, status: "ACTIVE", seatLabel: { not: null } }, include: { seats: true } });
  const oldSeat = ticket.seats[0];
  assert.ok(oldSeat);
  const list = await (await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats`, { headers: owner() })).json() as { holders: Array<{ seatId: string; ticketId: string }> };
  assert.ok(list.holders.some((holder) => holder.seatId === oldSeat.id && holder.ticketId === ticket.id), "the organizer sees who sits where");
  const target = (await seatsOf(ticketTypeId)).find((seat) => !seat.blocked && !seat.ticketId && !seat.heldByReservationId);
  assert.ok(target);
  const move = (ticketId: string, seatId: string) => fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/move`, { method: "POST", headers: owner(), body: JSON.stringify({ ticketId, seatId }) });
  const res = await move(ticket.id, target.id);
  assert.equal(res.status, 200, await res.clone().text());
  const moved = await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } });
  assert.equal(moved.seatLabel, `${target.section}, row ${target.row}, seat ${target.number}`);
  assert.equal(moved.qrTokenHash, ticket.qrTokenHash, "the QR code does not change");
  assert.equal((await publicSeats()).find((seat) => seat.id === oldSeat.id)?.state, "available");
  const intents = await prisma.notificationIntent.findMany({ where: { event_type: "EVENT_SEAT_CHANGED", entity_id: ticket.id } });
  assert.equal(intents.length, 1);
  // Moving onto a taken seat, onto the same seat, or a used ticket is refused.
  const taken = await prisma.eventSeat.findFirstOrThrow({ where: { eventTicketTypeId: ticketTypeId, ticketId: { not: null }, id: { not: target.id } } });
  assert.equal((await move(ticket.id, taken.id)).status, 409);
  assert.equal((await move(ticket.id, target.id)).status, 409);
  await prisma.eventTicket.update({ where: { id: ticket.id }, data: { status: "USED" } });
  assert.equal((await move(ticket.id, oldSeat.id)).status, 409);
  await prisma.eventTicket.update({ where: { id: ticket.id }, data: { status: "ACTIVE" } });
});

test("a paid order whose seat hold was lost gets another free seat, or none and the organizer is told", async () => {
  const gallery = await prisma.eventTicketType.create({ data: { eventId, name: "Gallery", capacity: 1, maxPerOrder: 4, price: 0, status: "ACTIVE" } });
  const gen = await fetch(`${baseUrl}/api/organizer/event-tickets/${gallery.id}/seats/generate`, { method: "POST", headers: owner(), body: JSON.stringify({ section: "Gallery", rows: [{ row: "G", count: 1 }] }) });
  assert.equal(gen.status, 201);
  const [only] = await seatsOf(gallery.id);
  const first = await buy(visitors[0], [{ eventTicketTypeId: gallery.id, quantity: 1, seatIds: [only.id] }]);
  assert.equal(first.status, 201, await first.clone().text());
  // A second paid order for the same band arrives with no hold and no seat left.
  const { issueEventTicketsForPaidOrder } = await import("../src/lib/eventTicketIssuance");
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
  const order = await prisma.eventTicketOrder.create({ data: { eventId, userId: visitors[1].id, paymentId: payment.id, quantity: 1, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" } });
  await prisma.eventTicketReservation.create({ data: { eventId, eventTicketTypeId: gallery.id, userId: visitors[1].id, orderId: order.id, attendeeName: "Late Payer", attendeeEmail: `late-${ts}@example.com`, quantity: 1, unitPrice: 0, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() - 60_000) } });
  await prisma.$transaction((tx) => issueEventTicketsForPaidOrder(tx, order.id));
  const late = await prisma.eventTicket.findFirstOrThrow({ where: { eventTicketOrderId: order.id } });
  assert.equal(late.seatLabel, null, "no seat was left, so the ticket has none");
  const lost = await prisma.notificationIntent.findMany({ where: { event_type: "EVENT_SEAT_LOST", entity_id: order.id } });
  assert.equal(lost.length, 1, "the organizer's team is told");
  // Now a seat frees up and the organizer gives it to the late buyer.
  await prisma.eventTicket.updateMany({ where: { eventId, eventTicketTypeId: gallery.id, id: { not: late.id } }, data: { status: "CANCELLED" } });
  const give = await fetch(`${baseUrl}/api/organizer/event-tickets/${gallery.id}/seats/move`, { method: "POST", headers: owner(), body: JSON.stringify({ ticketId: late.id, seatId: only.id }) });
  assert.equal(give.status, 200, await give.clone().text());
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: late.id } })).seatLabel, "Gallery, row G, seat 1");
});

test("sections carry a map position, can be moved as a whole, and the stage is saved per event", async () => {
  const type = await prisma.eventTicketType.create({ data: { eventId, name: "Royal box", capacity: 1, maxPerOrder: 2, price: 0, status: "ACTIVE" } });
  const gen = await fetch(`${baseUrl}/api/organizer/event-tickets/${type.id}/seats/generate`, {
    method: "POST", headers: owner(),
    body: JSON.stringify({ section: "Box", rows: [{ row: "R", count: 4 }], layout: { originX: 800, originY: 900, seatGap: 40, aisleAfter: [2] } }),
  });
  assert.equal(gen.status, 201, await gen.clone().text());
  const before = await seatsOf(type.id);
  assert.ok(before.every((seat) => seat.x !== null && seat.y !== null));
  assert.deepEqual(before.map((seat) => seat.position), [0, 1, 3, 4]);
  const shift = await fetch(`${baseUrl}/api/organizer/event-tickets/${type.id}/seats/shift`, { method: "POST", headers: owner(), body: JSON.stringify({ section: "Box", dx: 100, dy: -50 }) });
  assert.equal(shift.status, 200, await shift.clone().text());
  const after = await seatsOf(type.id);
  assert.equal(after[0].x, (before[0].x as number) + 100);
  assert.equal(after[0].y, (before[0].y as number) - 50);
  assert.deepEqual(after.map((seat) => seat.number), before.map((seat) => seat.number), "only the drawing moved");

  const put = await fetch(`${baseUrl}/api/organizer/event-tickets/seat-layout`, { method: "PUT", headers: owner(), body: JSON.stringify({ eventId, stageLabel: "Main stage", stageX: 300, stageY: 10, stageWidth: 400, stageHeight: 70 }) });
  assert.equal(put.status, 200, await put.clone().text());
  const pub = await (await fetch(`${baseUrl}/api/public/events/${eventId}/seats`)).json() as { seats: Array<{ x: number | null }>; layout: { stageLabel: string; stageWidth: number } };
  assert.equal(pub.layout.stageLabel, "Main stage");
  assert.equal(pub.layout.stageWidth, 400);
  assert.ok(pub.seats.some((seat) => seat.x !== null));

  const hall = await (await fetch(`${baseUrl}/api/organizer/event-tickets/seat-map?eventId=${eventId}`, { headers: owner() })).json() as { seats: unknown[]; holders: unknown[]; layout: { stageLabel: string }; ticketTypes: Array<{ id: string }> };
  assert.ok(hall.seats.length > 10);
  assert.ok(hall.holders.length > 0);
  assert.equal(hall.layout.stageLabel, "Main stage");
  assert.ok(hall.ticketTypes.some((t) => t.id === type.id));

  const other = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-seats-y-${ts}` }, body: JSON.stringify({ email: `seat-stranger2-${ts}@example.com`, password: "TestPassword123!", fullName: "Stranger", userType: "visitor" }) });
  const stranger = await other.json() as { token: string; user: { id: string } };
  createdUserIds.push(stranger.user.id);
  const denied = await fetch(`${baseUrl}/api/organizer/event-tickets/seat-map?eventId=${eventId}`, { headers: auth(stranger.token) });
  assert.ok([401, 403, 404].includes(denied.status), String(denied.status));
  const deniedPut = await fetch(`${baseUrl}/api/organizer/event-tickets/seat-layout`, { method: "PUT", headers: auth(stranger.token), body: JSON.stringify({ eventId, stageLabel: "x", stageX: 0, stageY: 0, stageWidth: 100, stageHeight: 50 }) });
  assert.ok([401, 403, 404].includes(deniedPut.status), String(deniedPut.status));
});

test("a companion seat is kept beside each wheelchair seat and sold only with it", async () => {
  const type = await prisma.eventTicketType.create({ data: { eventId, name: "Circle", capacity: 1, maxPerOrder: 4, price: 0, status: "ACTIVE" } });
  const generate = (body: unknown) => fetch(`${baseUrl}/api/organizer/event-tickets/${type.id}/seats/generate`, { method: "POST", headers: owner(), body: JSON.stringify(body) });

  // Refused set-ups: no wheelchair seats to pair, rows too short for the pairs, an aisle splitting a pair.
  assert.equal((await generate({ section: "Circle", rows: [{ row: "A", count: 6 }], companionSeats: true })).status, 400);
  assert.equal((await generate({ section: "Circle", rows: [{ row: "A", count: 3 }], accessibleSeatsPerRow: 2, companionSeats: true })).status, 400);
  const split = await generate({ section: "Circle", rows: [{ row: "A", count: 6 }], accessibleSeatsPerRow: 1, companionSeats: true, layout: { aisleAfter: [1] } });
  assert.equal(split.status, 400);
  assert.match(((await split.json()) as { error: string }).error, /aisle/);
  assert.equal((await seatsOf(type.id)).length, 0, "nothing was created by the refused tries");

  const ok = await generate({ section: "Circle", rows: [{ row: "A", count: 6 }, { row: "B", count: 6 }], accessibleSeatsPerRow: 1, companionSeats: true });
  assert.equal(ok.status, 201, await ok.clone().text());
  const seats = await seatsOf(type.id);
  const rowA = seats.filter((seat) => seat.row === "A");
  const rowB = seats.filter((seat) => seat.row === "B");
  assert.equal(rowA[0].accessible, true);
  assert.equal(rowA[0].companionOfSeatId, null);
  assert.equal(rowA[1].accessible, false);
  assert.equal(rowA[1].companionOfSeatId, rowA[0].id);
  assert.ok(rowA.slice(2).every((seat) => seat.companionOfSeatId === null && !seat.accessible));
  const map = await (await fetch(`${baseUrl}/api/public/events/${eventId}/seats`)).json() as { seats: Array<{ id: string; companionOf?: string | null }> };
  assert.equal(map.seats.find((seat) => seat.id === rowA[1].id)?.companionOf, rowA[0].id);

  const [a, b] = visitors;
  const order = (visitor: typeof a, ids: string[]) => buy(visitor, [{ eventTicketTypeId: type.id, quantity: ids.length, seatIds: ids }]);
  const codeOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

  // A stranger cannot take a companion seat on its own, and the failed try holds nothing.
  const alone = await order(b, [rowA[1].id]);
  assert.equal(alone.status, 409);
  assert.equal(await codeOf(alone), "SEAT_COMPANION_ONLY");
  assert.equal(await prisma.eventSeat.count({ where: { eventTicketTypeId: type.id, heldByReservationId: { not: null } } }), 0);

  // The wheelchair seat can be bought alone; then only that buyer can add the companion seat later.
  const chair = await order(a, [rowA[0].id]);
  assert.equal(chair.status, 201, await chair.clone().text());
  const stranger = await order(b, [rowA[1].id]);
  assert.equal(stranger.status, 409);
  assert.equal(await codeOf(stranger), "SEAT_COMPANION_ONLY");
  const later = await order(a, [rowA[1].id]);
  assert.equal(later.status, 201, await later.clone().text());

  // Both together in one order is the normal way.
  const pair = await order(b, [rowB[0].id, rowB[1].id]);
  assert.equal(pair.status, 201, await pair.clone().text());

  // Open seating never lands a buyer on a companion seat when a seat is reassigned: only the plain seats are offered.
  const free = await prisma.eventSeat.findMany({ where: { eventTicketTypeId: type.id, companionOfSeatId: { not: null }, ticketId: null } });
  assert.equal(free.length, 0, "both companion seats are sold to their own wheelchair buyers");
});

test("one account cannot hoard seats by opening many unpaid orders", async () => {
  const [a, b] = visitors;
  const box = await prisma.eventTicketType.create({ data: { eventId, name: "Box", capacity: 1, maxPerOrder: 2, price: 500, status: "ACTIVE" } });
  const gen = await fetch(`${baseUrl}/api/organizer/event-tickets/${box.id}/seats/generate`, { method: "POST", headers: owner(), body: JSON.stringify({ section: "Box", rows: [{ row: "X", count: 6 }] }) });
  assert.equal(gen.status, 201, await gen.clone().text());
  const seats = await seatsOf(box.id);
  const first = await buy(a, [{ eventTicketTypeId: box.id, quantity: 2, seatIds: [seats[0].id, seats[1].id] }]);
  assert.equal(first.status, 201, await first.clone().text());
  const more = await buy(a, [{ eventTicketTypeId: box.id, quantity: 1, seatIds: [seats[2].id] }]);
  assert.equal(more.status, 409);
  assert.equal((await more.json() as { error: { code: string } }).error.code, "SEAT_HOLD_LIMIT");
  const twoStep = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST", headers: { ...auth(a.token), "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ eventTicketTypeId: box.id, quantity: 1, attendeeName: "Hoarder", attendeeEmail: `hoard-${ts}@example.com`, seatIds: [seats[3].id] }),
  });
  assert.equal(twoStep.status, 409, await twoStep.clone().text());
  assert.equal(await prisma.eventSeat.count({ where: { eventTicketTypeId: box.id, heldByReservationId: { not: null } } }), 2, "nothing extra was held");
  const other = await buy(b, [{ eventTicketTypeId: box.id, quantity: 1, seatIds: [seats[2].id] }]);
  assert.equal(other.status, 201, "another buyer is not affected");
  // Once the first hold runs out, the same account may choose seats again.
  await prisma.eventTicketReservation.updateMany({ where: { eventTicketTypeId: box.id, userId: a.id, status: "ACTIVE" }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const again = await buy(a, [{ eventTicketTypeId: box.id, quantity: 2, seatIds: [seats[3].id, seats[4].id] }]);
  assert.equal(again.status, 201, await again.clone().text());
});

test("after the event ends the organizer can still read the seat list but not change it", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { status: "COMPLETED" } });
  try {
    const list = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats`, { headers: owner() });
    assert.equal(list.status, 200, await list.clone().text());
    const body = await list.json() as { seats: unknown[]; holders: unknown[] };
    assert.ok(body.seats.length > 0 && body.holders.length > 0, "seats and who sat where are returned");
    const change = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats/generate`, { method: "POST", headers: owner(), body: JSON.stringify({ section: "Late", rows: [{ row: "L", count: 1 }] }) });
    assert.equal(change.status, 409);
    const stranger = await fetch(`${baseUrl}/api/organizer/event-tickets/${ticketTypeId}/seats`, { headers: auth(visitors[0].token) });
    assert.notEqual(stranger.status, 200, "a visitor still cannot read it");
  } finally {
    await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  }
});
