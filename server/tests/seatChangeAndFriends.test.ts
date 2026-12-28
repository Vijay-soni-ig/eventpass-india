import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { closeExpiredSeatGroups, keepGroupForOrder } from "../src/lib/seatGroups";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";

// Changing your own seat, and booking with friends (seats kept together, everyone pays for their own).
const ts = Date.now();
const DAY = 24 * 60 * 60_000;
const password = "TestPassword123!";
let baseUrl: string;
let stop: () => Promise<void>;
let owner = "";
let organizerId = "";
let eventId = "";
const people: Record<string, { token: string; id: string }> = {};
const userIds: string[] = [];
let sectionNumber = 0;
let round = 0;

function call(method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  return fetch(baseUrl + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function ok<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  assert.equal(res.status, status, text);
  return JSON.parse(text) as T;
}

async function refused(res: Response, status: number, code?: string) {
  const text = await res.text();
  assert.equal(res.status, status, text);
  if (code) {
    const body = JSON.parse(text) as { code?: string; error: string | { code: string } };
    assert.equal(body.code ?? (body.error as { code: string }).code, code, text);
  }
}

async function signup(name: string) {
  const { token, user } = await ok<{ token: string; user: { id: string } }>(await call("POST", "/api/auth/signup", undefined, { email: `${name}-seatplay-${round}-${ts}@example.com`, password, fullName: `${name} Privatename`, userType: "visitor" }, { "X-Test-Rate-Limit-Key": `seatplay-${name}-${round}-${ts}` }), 201);
  userIds.push(user.id);
  return { token, id: user.id };
}

/** A ticket type of its own per test, with one row of seats, so the tests don't take each other's seats. */
async function makeType(count: number, options: { price?: number; maxPerOrder?: number; companions?: boolean; saleEndsAt?: Date } = {}) {
  const type = await prisma.eventTicketType.create({ data: { eventId, name: `Type ${++sectionNumber}`, capacity: 1, maxPerOrder: options.maxPerOrder ?? 6, price: options.price ?? 0, status: "ACTIVE", saleEndsAt: options.saleEndsAt } });
  await ok(await call("POST", `/api/organizer/event-tickets/${type.id}/seats/generate`, owner, { section: `S${sectionNumber}`, rows: [{ row: "A", count }], ...(options.companions ? { accessibleSeatsPerRow: 1, companionSeats: true } : {}) }), 201);
  const seats = await prisma.eventSeat.findMany({ where: { eventTicketTypeId: type.id }, orderBy: { position: "asc" } });
  return { typeId: type.id, seats, ids: seats.map((seat) => seat.id) };
}

function checkout(who: string, typeId: string, seatIds: string[], extra: Record<string, unknown> = {}) {
  return call("POST", "/api/event-ticket-orders/checkout", people[who].token, { attendeeName: `${who} Privatename`, attendeeEmail: `${who}-${ts}@example.com`, lines: [{ eventTicketTypeId: typeId, quantity: seatIds.length, seatIds }], ...extra }, { "Idempotency-Key": crypto.randomUUID() });
}

/** Buys free seats and gives back the ticket in each seat. */
async function own(who: string, typeId: string, seatIds: string[], extra = {}) {
  await ok(await checkout(who, typeId, seatIds, extra), 201);
  const seats = await prisma.eventSeat.findMany({ where: { id: { in: seatIds } } });
  return seatIds.map((id) => seats.find((seat) => seat.id === id)!.ticketId!);
}

const change = (who: string, ticketId: string, moves: Array<[string, string]>) => call("POST", `/api/event-tickets/${ticketId}/seat-change`, people[who].token, { moves: moves.map(([ticket, seatId]) => ({ ticketId: ticket, seatId })) });
const seatOf = async (ticketId: string) => (await prisma.eventSeat.findFirst({ where: { ticketId } }))?.id ?? null;
const keep = (who: string, seatIds: string[]) => call("POST", "/api/seat-groups", people[who].token, { eventId, seatIds });
const start = async (who: string, seatIds: string[]) => (await ok<{ token: string }>(await keep(who, seatIds), 201)).token;
interface View { status: string; waitingForFirst: boolean; startedByMe: boolean; starterName: string | null; expiresAt: string; keepUntil: string; seats: Array<{ id: string; state: string; mine: boolean; name: string | null }> }
const view = async (token: string, who?: string) => (await ok<{ group: View }>(await call("GET", `/api/seat-groups/${token}`, who && people[who].token))).group;
const stateOf = async (seatId: string, group?: string) => (await ok<{ seats: Array<{ id: string; state: string }> }>(await call("GET", `/api/public/events/${eventId}/seats${group ? `?group=${group}` : ""}`))).seats.find((seat) => seat.id === seatId)?.state;
const setEvent = (data: Parameters<typeof prisma.event.update>[0]["data"]) => prisma.event.update({ where: { id: eventId }, data });
const rules = (data: Record<string, unknown>) => call("PUT", "/api/organizer/event-tickets/seat-layout", owner, { eventId, ...data });
const endAll = () => prisma.eventSeatGroup.deleteMany({ where: { eventId } });
const futureStart = new Date(Date.now() + 30 * DAY);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  let ownerId = "";
  ({ token: owner, organizerId, userId: ownerId } = await bootstrapOrganizer(baseUrl, `seatplay-owner-${ts}`, ts));
  await setSubscription(organizerId, "enterprise", "active");
  eventId = (await prisma.event.create({
    data: {
      organizerId, ownerId, eventType: "CONFERENCE", title: `Seat play ${ts}`, status: "PUBLISHED", visibility: "public", timezone: "Asia/Kolkata", startDate: futureStart, endDate: futureStart,
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "CHECK_IN", enabled: true }] },
    },
  })).id;
});

// New people for every test, so one test's purchases don't use up the next one's allowance.
beforeEach(async () => {
  round += 1;
  await Promise.all(["asha", "ben", "chitra", "dev"].map(async (name) => { people[name] = await signup(name); }));
});

after(async () => {
  try {
    await prisma.eventSeatGroup.deleteMany({ where: { eventId } });
    await prisma.eventSeatLayout.deleteMany({ where: { eventId } });
    await prisma.eventCounterSale.deleteMany({ where: { eventId } });
    await prisma.refundRequest.deleteMany({ where: { organizerId } });
    await prisma.eventSeat.deleteMany({ where: { eventId } });
    await prisma.eventTicket.deleteMany({ where: { eventId } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId } });
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId }, select: { id: true, paymentId: true } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId } });
    await prisma.event.deleteMany({ where: { id: eventId } });
    await cleanupOrganizers([organizerId]);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

test("a holder moves to a free seat: the old one is free again, the QR code stays, and they are told once", async () => {
  const { typeId, ids } = await makeType(5);
  const [ticketId] = await own("asha", typeId, [ids[0]]);
  const before = await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticketId } });
  const page = await ok<{ allowed: boolean; closesAt: string; tickets: Array<{ id: string; seatId: string }>; seats: unknown[] }>(await call("GET", `/api/event-tickets/${ticketId}/seat-change`, people.asha.token));
  assert.equal(page.allowed, true);
  assert.deepEqual(page.tickets.map(({ id, seatId }) => ({ id, seatId })), [{ id: ticketId, seatId: ids[0] }]);
  assert.ok(page.seats.length >= 5);
  assert.equal((await ok<{ ticket: { seatChange: { allowed: boolean } } }>(await call("GET", `/api/event-tickets/${ticketId}`, people.asha.token))).ticket.seatChange.allowed, true);

  const done = await ok<{ tickets: Array<{ seatLabel: string }> }>(await change("asha", ticketId, [[ticketId, ids[3]]]));
  assert.match(done.tickets[0].seatLabel, /row A, seat 4$/);
  const now = await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticketId } });
  assert.equal(now.qrTokenHash, before.qrTokenHash);
  assert.equal(now.seatLabel, done.tickets[0].seatLabel);
  assert.equal(await stateOf(ids[0]), "available");
  assert.equal(await stateOf(ids[3]), "taken");
  const notices = await prisma.notificationIntent.findMany({ where: { event_type: "EVENT_SEAT_CHANGED", entity_id: ticketId } });
  assert.equal(notices.length, 1);
  assert.equal((notices[0].payload as { byHolder?: string }).byHolder, "yes");
  assert.equal(await prisma.auditLog.count({ where: { action: "eventTicket.seat_changed_by_holder", entityId: ticketId } }), 1);
  await refused(await change("asha", ticketId, [[ticketId, ids[3]]]), 409, "SAME_SEAT");
});

test("tickets of one booking move together, may swap seats, and all stay put when one seat is taken", async () => {
  const { typeId, ids } = await makeType(8);
  const [one, two] = await own("asha", typeId, [ids[0], ids[1]]);
  const [theirs] = await own("ben", typeId, [ids[5]]);
  await ok(await change("asha", one, [[one, ids[1]], [two, ids[0]]]));
  assert.deepEqual([await seatOf(one), await seatOf(two)], [ids[1], ids[0]]);
  // One stays, one moves.
  assert.equal((await ok<{ tickets: unknown[] }>(await change("asha", one, [[one, ids[1]], [two, ids[2]]]))).tickets.length, 1);
  await refused(await change("asha", one, [[one, ids[3]], [two, ids[5]]]), 409, "SEAT_TAKEN");
  assert.deepEqual([await seatOf(one), await seatOf(two), await seatOf(theirs)], [ids[1], ids[2], ids[5]], "nobody moved");
  await refused(await change("asha", one, [[one, ids[3]], [two, ids[3]]]), 409, "SEAT_DUPLICATE");
  assert.equal((await prisma.notificationIntent.count({ where: { event_type: "EVENT_SEAT_CHANGED", entity_id: one } })), 1 + 0, "one notice per change, for the ticket that was opened when it moved");
});

test("nobody moves someone else's ticket, takes another type's seat, or puts a stranger's ticket in their own change", async () => {
  const { typeId, ids } = await makeType(5);
  const other = await makeType(2);
  const [mine] = await own("asha", typeId, [ids[0]]);
  const [laterOrder] = await own("asha", typeId, [ids[1]]);
  const [theirs] = await own("ben", typeId, [ids[2]]);
  assert.equal((await call("GET", `/api/event-tickets/${mine}/seat-change`, people.ben.token)).status, 404);
  await refused(await change("ben", mine, [[mine, ids[4]]]), 404);
  await refused(await change("asha", mine, [[theirs, ids[4]]]), 404);
  await refused(await change("asha", mine, [[laterOrder, ids[4]]]), 404);
  await refused(await change("asha", mine, [[mine, other.ids[0]]]), 404, "SEAT_NOT_FOUND");
  assert.equal((await call("POST", `/api/event-tickets/${mine}/seat-change`, undefined, { moves: [] })).status, 401);
  await refused(await change("asha", mine, []), 400);
  await refused(await call("POST", `/api/event-tickets/${mine}/seat-change`, people.asha.token, { moves: [{ ticketId: "x", seatId: "y" }] }), 400);
  assert.equal(await seatOf(mine), ids[0]);
});

test("a used, refunded or refund-waiting ticket, and an event that is over or off, keep their seats", async () => {
  const { typeId, ids } = await makeType(4);
  const [ticketId] = await own("asha", typeId, [ids[0]]);
  const tryIt = () => change("asha", ticketId, [[ticketId, ids[2]]]);
  const ticket = await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticketId }, include: { eventTicketOrder: true } });
  for (const [status, code] of [["USED", "USED"], ["REFUNDED", "NOT_ACTIVE"], ["CANCELLED", "NOT_ACTIVE"]] as const) {
    await prisma.eventTicket.update({ where: { id: ticketId }, data: { status } });
    await refused(await tryIt(), 409, code);
  }
  await prisma.eventTicket.update({ where: { id: ticketId }, data: { status: "ACTIVE" } });
  const asked = await prisma.refundRequest.create({ data: { paymentId: ticket.eventTicketOrder.paymentId, eventTicketId: ticketId, kind: "TICKET", organizerId, requesterUserId: people.asha.id, reason: "Can't come" } });
  await refused(await tryIt(), 409, "REFUND_WAITING");
  await prisma.refundRequest.delete({ where: { id: asked.id } });
  try {
    await setEvent({ status: "CANCELLED" });
    await refused(await tryIt(), 409, "EVENT_OVER");
    await setEvent({ status: "PUBLISHED", startDate: new Date(Date.now() - 3 * DAY), endDate: new Date(Date.now() - 2 * DAY) });
    await refused(await tryIt(), 409, "EVENT_OVER");
    // Started today, with days still to go.
    await setEvent({ startDate: new Date(Date.now() - 2 * DAY), endDate: futureStart });
    await refused(await tryIt(), 409, "TOO_LATE");
    await setEvent({ startDate: futureStart });
    // The organizer's own rules.
    await ok(await rules({ seatChangeCutoffHours: 720 }));
    await setEvent({ startDate: new Date(Date.now() + 10 * DAY) });
    await refused(await tryIt(), 409, "TOO_LATE");
    await ok(await rules({ seatChangeCutoffHours: 24, seatChangesAllowed: false }));
    await refused(await tryIt(), 409, "OFF");
    const answer = await ok<{ allowed: boolean; message: string }>(await call("GET", `/api/event-tickets/${ticketId}/seat-change`, people.asha.token));
    assert.equal(answer.allowed, false);
    assert.match(answer.message, /organizer/);
    assert.equal((await rules({ seatChangeCutoffHours: -1 })).status, 400);
    assert.equal((await call("PUT", "/api/organizer/event-tickets/seat-layout", people.asha.token, { eventId, seatChangesAllowed: true })).status, 403);
    await ok(await rules({ seatChangesAllowed: true }));
    // Sales are over and the event page is private: people who hold a ticket may still move.
    await setEvent({ visibility: "private" });
    await prisma.eventTicketType.update({ where: { id: typeId }, data: { status: "ARCHIVED" } });
    await ok(await tryIt());
  } finally {
    await setEvent({ status: "PUBLISHED", visibility: "public", startDate: futureStart, endDate: futureStart });
    await rules({ seatChangesAllowed: true, seatChangeCutoffHours: 0 });
  }
});

test("two people who want the same free seat: exactly one gets it, whether they buy or move", async () => {
  const { typeId, ids } = await makeType(6);
  const [a] = await own("asha", typeId, [ids[0]]);
  const [b] = await own("ben", typeId, [ids[1]]);
  const answers = await Promise.all([change("asha", a, [[a, ids[4]]]), change("ben", b, [[b, ids[4]]]), checkout("chitra", typeId, [ids[4]])]);
  assert.equal(answers.filter((res) => res.ok).length, 1, answers.map((res) => res.status).join());
  assert.ok(answers.every((res) => res.ok || res.status === 409));
  assert.equal(await prisma.eventSeat.count({ where: { eventTicketTypeId: typeId, ticketId: { not: null } } }), answers[2].ok ? 3 : 2);
});

test("scanning a ticket at the door while its holder changes seat never hangs or loses either", async () => {
  const { typeId, ids } = await makeType(4);
  const [ticketId] = await own("asha", typeId, [ids[0]]);
  let release = () => {};
  const scanned = new Promise<void>((resolve) => { release = resolve; });
  const door = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "event_tickets" WHERE "id" = ${ticketId} FOR UPDATE`;
    release();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${eventId} FOR UPDATE`;
  });
  await scanned;
  await refused(await change("asha", ticketId, [[ticketId, ids[2]]]), 409, "TICKET_BUSY");
  await door;
  await ok(await change("asha", ticketId, [[ticketId, ids[2]]]));
});

test("a wheelchair seat and its companion seat stay together", async () => {
  const { typeId, seats, ids } = await makeType(8, { companions: true });
  const wheelchair = seats.find((seat) => seat.accessible)!;
  const companion = seats.find((seat) => seat.companionOfSeatId === wheelchair.id)!;
  const [free, alsoFree, third] = ids.filter((id) => id !== wheelchair.id && id !== companion.id);
  const [one, two] = await own("asha", typeId, [free, alsoFree]);
  await refused(await change("asha", one, [[one, companion.id]]), 409, "SEAT_COMPANION_ONLY");
  await ok(await change("asha", one, [[one, wheelchair.id], [two, companion.id]]));
  await refused(await change("asha", one, [[one, third]]), 409, "SEAT_COMPANION_LEFT");
  await ok(await change("asha", two, [[two, free]]), 200);
  await ok(await change("asha", one, [[one, third]]));
  // The organizer decides for themselves.
  await ok(await call("POST", `/api/organizer/event-tickets/${typeId}/seats/move`, owner, { ticketId: one, seatId: companion.id }));
});

test("a seat the counter took from the ones kept off sale goes off sale again when its ticket moves", async () => {
  const { typeId, ids } = await makeType(4);
  const [ticketId] = await own("asha", typeId, [ids[0]]);
  const { eventTicketOrderId: orderId } = await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticketId } });
  await prisma.eventCounterSale.create({ data: { orderId, eventId, kind: "GUEST", soldByUserId: people.dev.id, keptBackSeatIds: [ids[0]], idempotencyKey: crypto.randomUUID(), requestHash: "test" } });
  await prisma.user.update({ where: { id: people.asha.id }, data: { emailVerifiedAt: new Date() } });
  await ok(await change("asha", ticketId, [[ticketId, ids[2]]]));
  assert.equal(await stateOf(ids[0]), "blocked");
  assert.equal((await prisma.eventTicketType.findUniqueOrThrow({ where: { id: typeId } })).capacity, 3);
});

test("friends: the seats are kept for the link, everyone buys their own, and only first names are shown", async () => {
  await endAll();
  const { typeId, ids } = await makeType(6);
  const token = await start("asha", ids.slice(0, 3));
  assert.ok(token.length >= 22);
  assert.equal(await stateOf(ids[0]), "taken", "off the public map");
  assert.equal(await stateOf(ids[0], token), "available", "free for someone with the link");
  assert.equal(await stateOf(ids[0]), "taken", "and what the group sees doesn't leak into the shared answer");
  const live = await ok<{ states: string }>(await call("GET", `/api/public/events/${eventId}/seats/state?group=${token}`));
  const shared = await ok<{ states: string }>(await call("GET", `/api/public/events/${eventId}/seats/state`));
  assert.notEqual(live.states, shared.states);
  await refused(await checkout("dev", typeId, [ids[0]]), 409, "SEAT_TAKEN");
  await refused(await checkout("dev", typeId, [ids[0]], { groupToken: "made-up" }), 409, "SEAT_TAKEN");

  const first = await view(token);
  assert.equal(first.status, "open");
  assert.equal(first.waitingForFirst, true);
  assert.equal(first.starterName, null, "a stranger with the link gets no names");
  const minutesLeft = (Date.parse(first.expiresAt) - Date.now()) / 60_000;
  assert.ok(minutesLeft > 13 && minutesLeft <= 15, String(minutesLeft));

  await own("ben", typeId, [ids[1]], { groupToken: token });
  const open = await view(token);
  assert.equal(open.waitingForFirst, false);
  assert.equal(open.expiresAt, open.keepUntil, "once someone has paid the others get the full time");
  assert.deepEqual(open.seats.map((seat) => seat.state), ["free", "taken", "free"]);
  assert.ok(!JSON.stringify(open).includes("ben"));
  const signedIn = await view(token, "asha");
  assert.equal(signedIn.startedByMe, true);
  assert.equal(signedIn.seats[1].name, "ben");
  assert.ok(!JSON.stringify(signedIn).includes("Privatename") && !JSON.stringify(signedIn).includes("@"));
  assert.equal((await view(token, "ben")).seats[1].mine, true);
  const told = await prisma.notificationIntent.findMany({ where: { event_type: "EVENT_SEAT_FRIEND_JOINED", payload: { path: ["userId"], equals: people.asha.id } } });
  assert.equal(told.length, 1);
  assert.equal((told[0].payload as { left: string }).left, "2");

  await Promise.all([own("asha", typeId, [ids[0]], { groupToken: token }), own("chitra", typeId, [ids[2]], { groupToken: token })]);
  assert.equal((await view(token)).status, "complete");
  assert.ok((await prisma.eventSeatGroup.findUniqueOrThrow({ where: { token } })).endedAt, "everyone paid, so the booking is closed");
  assert.equal(await prisma.eventSeat.count({ where: { eventTicketTypeId: typeId, ticketId: { not: null } } }), 3);
});

test("friends: two of them who want the same seat at the same moment, only one gets it", async () => {
  await endAll();
  const { typeId, ids } = await makeType(3);
  const token = await start("asha", [ids[0], ids[1]]);
  const answers = await Promise.all(["ben", "chitra", "dev"].map((who) => checkout(who, typeId, [ids[0]], { groupToken: token })));
  assert.deepEqual(answers.map((res) => res.status).sort(), [201, 409, 409]);
});

test("friends: an unpaid checkout gives the seat back to the group, and the time covers a checkout that is under way", async () => {
  await endAll();
  const { typeId, ids } = await makeType(4);
  const token = await start("asha", [ids[0], ids[1]]);
  const reservation = async () => {
    const { reservation: made } = { reservation: await prisma.eventTicketReservation.create({ data: { eventTicketTypeId: typeId, eventId, userId: people.ben.id, attendeeName: "Ben", attendeeEmail: "b@example.com", quantity: 1, unitPrice: 0, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 60_000) } }) };
    await prisma.eventSeat.update({ where: { id: ids[0] }, data: { heldByReservationId: made.id } });
    return made.id;
  };
  const held = await reservation();
  assert.equal((await view(token)).seats[0].state, "paying");
  assert.equal((await view(token, "ben")).seats[0].mine, true);
  await refused(await checkout("chitra", typeId, [ids[0]], { groupToken: token }), 409, "SEAT_TAKEN");
  await prisma.eventTicketReservation.update({ where: { id: held }, data: { status: "CANCELLED" } });
  assert.equal((await view(token)).seats[0].state, "free");
  assert.equal(await stateOf(ids[0]), "taken", "still kept for the friends, not for everyone");
});

test("friends: when the time is over the seats are free for everyone, tickets stay, and the starter hears it once", async () => {
  await endAll();
  const { typeId, ids } = await makeType(4);
  const token = await start("asha", ids.slice(0, 3));
  const [ticketId] = await own("ben", typeId, [ids[0]], { groupToken: token });
  const { id } = await prisma.eventSeatGroup.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await view(token)).status, "ended");
  assert.equal(await stateOf(ids[1]), "available", "free the moment the time is over, before any clean-up runs");
  await closeExpiredSeatGroups();
  await closeExpiredSeatGroups();
  const notices = await prisma.notificationIntent.findMany({ where: { event_type: "EVENT_SEAT_GROUP_ENDED", entity_id: id } });
  assert.equal(notices.length, 1);
  assert.equal((notices[0].payload as { bought: string }).bought, "1");
  assert.equal(await seatOf(ticketId), ids[0]);
  // The old link still buys a seat, as anyone could.
  const [late] = await own("chitra", typeId, [ids[1]], { groupToken: token });
  assert.ok(late);
  assert.equal((await prisma.eventSeat.findUniqueOrThrow({ where: { id: ids[1] } })).groupId, null, "and the link never shows who bought it");
});

test("friends: one unpaid checkout after another can't keep the seats for long", async () => {
  await endAll();
  const { ids } = await makeType(3);
  const token = await start("asha", [ids[0], ids[1]]);
  const { id, createdAt, expiresAt } = await prisma.eventSeatGroup.findUniqueOrThrow({ where: { token } });
  const keep = async (minutesFromStart: number) => {
    await prisma.$transaction((tx) => keepGroupForOrder(tx, id, new Date(createdAt.getTime() + minutesFromStart * 60_000)));
    return Math.round(((await prisma.eventSeatGroup.findUniqueOrThrow({ where: { id } })).expiresAt.getTime() - createdAt.getTime()) / 60_000);
  };
  assert.equal(await keep(5), Math.round((expiresAt.getTime() - createdAt.getTime()) / 60_000), "never shorter");
  assert.equal(await keep(25), 25);
  assert.equal(await keep(40), 30);
  assert.equal(await keep(70), 30);
});

test("friends: the starter ends it, nobody else can", async () => {
  await endAll();
  const { typeId, ids } = await makeType(4);
  const token = await start("asha", [ids[0], ids[1]]);
  await own("ben", typeId, [ids[0]], { groupToken: token });
  await refused(await call("POST", `/api/seat-groups/${token}/end`, people.ben.token), 404);
  assert.equal((await call("POST", `/api/seat-groups/${token}/end`)).status, 401);
  assert.equal((await ok<{ groups: Array<{ token: string }> }>(await call("GET", "/api/seat-groups/mine", people.asha.token))).groups[0].token, token);
  assert.equal((await ok<{ groups: unknown[] }>(await call("GET", "/api/seat-groups/mine", people.ben.token))).groups.length, 0);
  await ok(await call("POST", `/api/seat-groups/${token}/end`, people.asha.token));
  await ok(await call("POST", `/api/seat-groups/${token}/end`, people.asha.token));
  assert.equal(await stateOf(ids[1]), "available");
  assert.equal(await stateOf(ids[0]), "taken");
  assert.equal((await call("GET", "/api/seat-groups/no-such-link")).status, 404);
  assert.equal(await prisma.notificationIntent.count({ where: { event_type: "EVENT_SEAT_GROUP_ENDED", payload: { path: ["eventId"], equals: eventId } } }), 1, "someone who ends it themselves needs no notice");
});

test("friends: what is refused when starting", async () => {
  await endAll();
  const { typeId, ids } = await makeType(14);
  assert.equal((await call("POST", "/api/seat-groups", undefined, { eventId, seatIds: ids.slice(0, 2) })).status, 401);
  await refused(await keep("asha", [ids[0]]), 400, "GROUP_TOO_SMALL");
  await refused(await keep("asha", [ids[0], ids[0]]), 400, "GROUP_TOO_SMALL");
  assert.equal((await keep("asha", ids.slice(0, 11))).status, 400);
  await refused(await keep("asha", ids.slice(0, 7)), 409, "MAX_PER_ORDER");
  await refused(await keep("asha", [ids[0], crypto.randomUUID()]), 404, "SEAT_NOT_FOUND");
  await own("ben", typeId, [ids[13]]);
  await refused(await keep("asha", [ids[12], ids[13]]), 409, "SEAT_TAKEN");
  assert.equal(await prisma.eventSeatGroup.count({ where: { eventId } }), 0, "nothing is left of a refused start");

  const paid = await makeType(3, { price: 200 });
  const ending = await makeType(3, { saleEndsAt: new Date(Date.now() + 5 * 60_000) });
  await refused(await keep("asha", ending.ids.slice(0, 2)), 409, "GROUP_TOO_LATE");
  const soon = await makeType(3, { saleEndsAt: new Date(Date.now() + 40 * 60_000) });
  const soonToken = await start("asha", soon.ids.slice(0, 2));
  assert.ok(Date.parse((await view(soonToken)).keepUntil) <= Date.now() + 40 * 60_000, "never kept past the end of sales");
  const again = await keep("asha", ids.slice(0, 2));
  const body = await again.json() as { error: { code: string; token: string } };
  assert.equal(body.error.code, "GROUP_OPEN");
  assert.equal(body.error.token, soonToken);
  for (let more = 0; more < 2; more += 1) {
    await prisma.eventSeatGroup.updateMany({ where: { eventId }, data: { endedAt: new Date() } });
    await start("asha", ids.slice(0, 2));
  }
  await prisma.eventSeatGroup.updateMany({ where: { eventId }, data: { endedAt: new Date() } });
  await refused(await keep("asha", ids.slice(0, 2)), 429, "GROUP_LIMIT");
  await start("ben", paid.ids.slice(0, 2));

  await ok(await rules({ friendBookingAllowed: false }));
  await refused(await keep("chitra", ids.slice(3, 5)), 409, "GROUP_OFF");
  await ok(await rules({ friendBookingAllowed: true }));
  await setEvent({ status: "DRAFT" });
  assert.equal((await keep("chitra", ids.slice(3, 5))).status, 404);
  await setEvent({ status: "PUBLISHED" });
});

test("friends: a companion seat needs its wheelchair seat in the group too", async () => {
  await endAll();
  const { seats, typeId } = await makeType(8, { companions: true });
  const companion = seats.find((seat) => seat.companionOfSeatId)!;
  const other = seats.find((seat) => !seat.accessible && !seat.companionOfSeatId)!;
  await refused(await keep("chitra", [companion.id, other.id]), 409, "SEAT_COMPANION_ONLY");
  const token = await start("chitra", [companion.id, companion.companionOfSeatId!]);
  await refused(await checkout("dev", typeId, [companion.id], { groupToken: token }), 409, "SEAT_COMPANION_ONLY");
  await own("dev", typeId, [companion.companionOfSeatId!, companion.id], { groupToken: token });
});

test("friends: two starters who want the same seat, and two starts by one person, end with one group", async () => {
  await endAll();
  const { ids } = await makeType(5);
  const rivals = await Promise.all([keep("chitra", [ids[0], ids[1]]), keep("dev", [ids[1], ids[2]])]);
  assert.deepEqual(rivals.map((res) => res.status).sort(), [201, 409]);
  await endAll();
  const twice = await Promise.all([keep("chitra", [ids[0], ids[1]]), keep("chitra", [ids[2], ids[3]])]);
  assert.deepEqual(twice.map((res) => res.status).sort(), [201, 409]);
});

test("friends: kept seats count as sold everywhere, except for someone with the link", async () => {
  await endAll();
  const { typeId, ids } = await makeType(3);
  const token = await start("asha", [ids[0], ids[1]]);
  const left = async (query = "") => (await ok<{ ticketTypes: Array<{ id: string; remaining: number }> }>(await call("GET", `/api/public/events/${eventId}/tickets${query}`))).ticketTypes.find((type) => type.id === typeId)!.remaining;
  assert.equal(await left(), 1);
  assert.equal(await left(`?group=${token}`), 3);
  await own("dev", typeId, [ids[2]]);
  assert.equal(await left(), 0);
  await own("ben", typeId, [ids[0]], { groupToken: token });
  assert.equal(await left(`?group=${token}`), 1);
  // Nor can someone be moved into a seat that is kept, and the counter can't give it away.
  const mover = await prisma.eventSeat.findUniqueOrThrow({ where: { id: ids[2] } });
  await refused(await change("dev", mover.ticketId!, [[mover.ticketId!, ids[1]]]), 409, "SEAT_TAKEN");
  await refused(await call("POST", `/api/organizer/event-tickets/${typeId}/seats/move`, owner, { ticketId: mover.ticketId, seatId: ids[1] }), 409, "SEAT_TAKEN");
  assert.equal(await seatOf(mover.ticketId!), ids[2], "a refused move leaves the ticket in its seat");

  const counter = await makeType(3);
  await start("ben", [counter.ids[0], counter.ids[1]]);
  const give = (seatId: string) => call("POST", "/api/organizer/counter-sales", owner, { eventId, kind: "GUEST", guestReason: "SPONSOR", attendeeName: "Guest Person", lines: [{ eventTicketTypeId: counter.typeId, quantity: 1, seatIds: [seatId] }] }, { "Idempotency-Key": crypto.randomUUID() });
  await refused(await give(counter.ids[0]), 409, "SEAT_TAKEN");
  await ok(await give(counter.ids[2]), 201);
  await refused(await give(counter.ids[1]), 409);
});

test("friends: a paid seat, from the checkout through the payment to the ticket", async () => {
  await endAll();
  const { typeId, ids } = await makeType(4, { price: 250 });
  await ok(await call("PUT", `/api/organizer/payment-account/${organizerId}/direct`, owner, { enabled: true, upiId: "seatplay@okhdfcbank", payeeName: "Seat Play", instructions: "" }), 201);
  const token = await start("asha", [ids[0], ids[1]]);
  const { order, payment } = await ok<{ order: { id: string }; payment: { id: string } }>(await checkout("ben", typeId, [ids[0]], { groupToken: token, paymentMethod: "direct" }), 201);
  const paying = await view(token);
  assert.equal(paying.seats[0].state, "paying");
  const hold = await prisma.eventTicketReservation.findFirstOrThrow({ where: { orderId: order.id } });
  assert.ok(Date.parse(paying.expiresAt) > hold.expiresAt.getTime(), "the group outlives the checkout");
  assert.ok(paying.expiresAt < paying.keepUntil);
  await ok(await call("POST", `/api/event-ticket-orders/${order.id}/direct-payment`, people.ben.token, { utr: `4${String(ts).slice(-11)}` }));
  const sent = await view(token);
  assert.equal(sent.expiresAt, sent.keepUntil);
  // The group ends while the organizer still has to confirm: the seat stays with the person who paid.
  await ok(await call("POST", `/api/seat-groups/${token}/end`, people.asha.token));
  assert.equal(await stateOf(ids[0]), "taken");
  assert.equal(await stateOf(ids[1]), "available");
  await ok(await call("POST", `/api/organizer/payments/${payment.id}/direct/confirm`, owner, {}));
  const seat = await prisma.eventSeat.findUniqueOrThrow({ where: { id: ids[0] }, include: { ticket: true } });
  assert.equal(seat.ticket?.userId, people.ben.id);
  assert.equal((await view(token)).seats[0].state, "taken");
});
