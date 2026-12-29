import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { saleLineState, ticketSale, TURN_MINUTES } from "../src/lib/saleLine";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { startTestServer } from "./helpers/testServer";

/** The waiting line: everybody keeps their place, only people whose turn it is can buy, and the exact stock is sold. */

const ts = Date.now();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let baseUrl: string;
let stop: () => Promise<void>;
let owner = "";
let ownerId = "";
let organizerId = "";
let exhibitionId = "";
const userIds: string[] = [];
const placesBefore = process.env.SALE_LINE_TICKET_PLACES;

type Person = { token: string; userId: string };

async function call<T = Record<string, unknown>>(token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, text };
}
const people = (label: string, count: number): Promise<Person[]> => Promise.all(Array.from({ length: count }, async (_, i) => {
  const person = await signupUser(baseUrl, `line-${label}-${i}-${ts}@example.com`, `Visitor ${label} ${i}`, "visitor");
  userIds.push(person.userId);
  return person;
}));

async function makeEvent(label: string, { capacity = 100, startDate = new Date(Date.now() + 30 * DAY), startTime = null as string | null, ...data } = {} as { capacity?: number; startDate?: Date; startTime?: string | null; ticketLineEnabled?: boolean; entryCodeHours?: number }) {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId, eventType: "CONFERENCE", title: `Line ${label} ${ts}`, status: "PUBLISHED", visibility: "public", timezone: "Asia/Kolkata", startDate, endDate: startDate, startTime, ...data,
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "CHECK_IN", enabled: true }] },
      ticketTypes: { create: { name: "Entry", capacity, price: 0, maxPerOrder: 4 } },
    },
    include: { ticketTypes: true },
  });
  return { eventId: event.id, typeId: event.ticketTypes[0].id };
}
const checkout = (person: Person, typeId: string, quantity = 1) => call<{ order?: { id: string }; error?: { code: string } }>(person.token, "POST", "/event-ticket-orders/checkout", { attendeeName: "Line Visitor", attendeeEmail: `line-${person.userId}@example.com`, lines: [{ eventTicketTypeId: typeId, quantity }] }, { "Idempotency-Key": crypto.randomUUID() });
const join = (person: Person, eventId: string, body = {}) => call<{ state: string; ahead?: number; until?: string }>(person.token, "POST", `/sale-line/tickets/${eventId}`, body);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "sale-line", ts);
  ({ token: owner, organizerId, userId: ownerId } = organizer);
  exhibitionId = organizer.firstExhibitionId;
  await setSubscription(organizerId, "enterprise", "active");
});

after(async () => {
  if (placesBefore === undefined) delete process.env.SALE_LINE_TICKET_PLACES;
  else process.env.SALE_LINE_TICKET_PLACES = placesBefore;
  await cleanupOrganizers([organizerId]);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await stop();
  await prisma.$disconnect();
});

test("without the line nothing changes, and a quiet line lets people straight in", async () => {
  const { eventId, typeId } = await makeEvent("quiet");
  const [asha, ben] = await people("quiet", 2);
  assert.equal((await join(asha, eventId)).body.state, "none");
  assert.equal((await checkout(asha, typeId)).status, 201);

  const on = await call(owner, "PUT", `/organizer/sale-line/${eventId}`, { ticketLineEnabled: true });
  assert.equal(on.status, 200, on.text);
  const early = await checkout(ben, typeId);
  assert.equal(early.status, 409);
  assert.equal(early.body.error?.code, "LINE_TURN");
  const reserve = await call<{ error: { code: string } }>(ben.token, "POST", "/event-ticket-reservations", { eventTicketTypeId: typeId, attendeeName: "Ben", attendeeEmail: "ben@example.com", quantity: 1 });
  assert.equal(reserve.body.error?.code, "LINE_TURN", "the two-step way in is closed too");
  assert.equal((await join(ben, eventId)).body.state, "in");
  assert.equal((await checkout(ben, typeId)).status, 201);
  const shown = await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`).then((res) => res.json());
  assert.equal(shown.ticketLine, true);
});

test("a busy sale: nobody loses their place on refresh, and the next one goes in when someone has ordered", async () => {
  process.env.SALE_LINE_TICKET_PLACES = "1";
  const { eventId, typeId } = await makeEvent("busy", { ticketLineEnabled: true });
  const [first, second, third] = await people("busy", 3);
  assert.equal((await join(first, eventId)).body.state, "in");
  await sleep(5);
  assert.deepEqual([(await join(second, eventId)).body.state, (await join(second, eventId)).body.ahead], ["waiting", 0]);
  await sleep(5);
  for (let i = 0; i < 3; i += 1) assert.equal((await join(third, eventId)).body.ahead, 1, "asking again keeps the same place");
  assert.equal(await prisma.saleLinePlace.count({ where: { eventId } }), 3);
  assert.equal((await checkout(third, typeId)).body.error?.code, "LINE_TURN");

  assert.equal((await checkout(first, typeId)).status, 201);
  await sleep(1100);
  // The last one asks first, and still doesn't pass the one in front.
  assert.equal((await join(third, eventId)).body.state, "waiting");
  assert.equal((await join(second, eventId)).body.state, "in");
  assert.equal((await checkout(first, typeId)).status, 201, "someone who ordered can correct it without lining up again");
});

test("load: 40 people for 25 tickets sell exactly 25", async () => {
  process.env.SALE_LINE_TICKET_PLACES = "5";
  const { eventId, typeId } = await makeEvent("load", { capacity: 25, ticketLineEnabled: true });
  const crowd = await people("load", 40);
  let mostInside = 0;
  let selling = true;
  const watch = (async () => {
    while (selling) {
      mostInside = Math.max(mostInside, await prisma.saleLinePlace.count({ where: { eventId, admittedAt: { not: null }, finishedAt: null, expiresAt: { gt: new Date() } } }));
      await sleep(20);
    }
  })();
  const results = await Promise.all(crowd.map(async (person) => {
    for (let i = 0; i < 200; i += 1) {
      const { body } = await call<{ state: string }>(person.token, "POST", `/sale-line/tickets/${eventId}`, {}, { "X-Test-Rate-Limit-Key": crypto.randomUUID() });
      if (body.state === "in") return (await checkout(person, typeId)).status === 201 ? "bought" : "refused";
      if (body.state === "sold_out") return "sold_out";
      await sleep(150);
    }
    return "stuck";
  }));
  selling = false;
  await watch;
  assert.equal(results.filter((result) => result === "bought").length, 25);
  assert.equal(results.filter((result) => result === "stuck").length, 0);
  assert.equal(await prisma.eventTicket.count({ where: { eventId } }), 25);
  assert.ok(mostInside > 0 && mostInside <= 5, `never more than 5 choosing at once, saw ${mostInside}`);
});

test("before the opening everybody gets a random place, and latecomers go behind them", async () => {
  process.env.SALE_LINE_TICKET_PLACES = "1";
  const { eventId, typeId } = await makeEvent("opening", { ticketLineEnabled: true });
  const opensAt = new Date(Date.now() + 2 * 60 * MINUTE);
  await prisma.eventTicketType.update({ where: { id: typeId }, data: { saleStartsAt: opensAt } });
  const crowd = await people("opening", 4);
  const line = (person: Person) => ({ eventId, kind: "TICKETS" as const, holderKey: person.userId, userId: person.userId, opensAt });
  assert.equal((await ticketSale(eventId)).opensAt?.getTime(), opensAt.getTime());
  assert.equal((await saleLineState(line(crowd[0]))).state, "early");
  const soon = new Date(opensAt.getTime() - 10 * MINUTE);
  for (const person of crowd.slice(0, 3)) assert.equal((await saleLineState(line(person), { now: soon })).state, "waiting");
  const places = await prisma.saleLinePlace.findMany({ where: { eventId } });
  assert.ok(places.every((place) => place.sortKey < BigInt(opensAt.getTime()) && place.admittedAt === null));

  const opened = new Date(opensAt.getTime() + 1000);
  await prisma.saleLinePlace.updateMany({ where: { eventId }, data: { lastSeenAt: opened } });
  const late = await saleLineState(line(crowd[3]), { now: opened });
  assert.equal(late.state, "waiting", "someone who was there before the opening went in first");
  assert.equal(late.state === "waiting" && late.ahead, 2);
  const inside = await prisma.saleLinePlace.findFirstOrThrow({ where: { eventId, admittedAt: { not: null } } });
  assert.equal(inside.id, [...places].sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))[0].id);
});

test("someone away is passed over and goes in when back; a missed turn needs a tap to line up again", async () => {
  process.env.SALE_LINE_TICKET_PLACES = "1";
  const { eventId } = await makeEvent("away", { ticketLineEnabled: true });
  const [first, away, last] = await people("away", 3);
  const line = (person: Person) => ({ eventId, kind: "TICKETS" as const, holderKey: person.userId, userId: person.userId, opensAt: null });
  const start = Date.now();
  const at = (ms: number) => ({ now: new Date(start + ms) });
  assert.equal((await saleLineState(line(first), at(0))).state, "in");
  assert.equal((await saleLineState(line(away), at(10))).state, "waiting");
  assert.equal((await saleLineState(line(last), at(20))).state, "waiting");
  const later = TURN_MINUTES * MINUTE + 1000;
  assert.equal((await saleLineState(line(last), at(later))).state, "in", "the one who is away doesn't hold up the line");
  assert.equal((await saleLineState(line(away), at(later + 3000))).state, "waiting");
  assert.equal((await saleLineState(line(first), at(later + 5000))).state, "missed");
  assert.equal((await saleLineState(line(first), { again: true, ...at(later + 6000) })).state, "waiting");
  assert.equal((await saleLineState(line(away), at(2 * later + 5000))).state, "in", "back in front of the one who joined again");
});

test("stalls open at a set time, one company at a time through the line, and a stall kept for someone is theirs", async () => {
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } });
  const past = await call(owner, "PUT", `/organizer/sale-line/${eventId}`, { stallBookingOpensAt: new Date(Date.now() - MINUTE).toISOString() });
  assert.equal(past.status, 400);
  const set = await call(owner, "PUT", `/organizer/sale-line/${eventId}`, { stallBookingOpensAt: new Date(Date.now() + DAY).toISOString() });
  assert.equal(set.status, 200, set.text);

  const exhibitors = await Promise.all(["one", "two"].map((label) => applyAsExhibitor(baseUrl, exhibitionId, `line-${label}`, ts)));
  for (const exhibitor of exhibitors) {
    assert.equal((await approveParticipation(baseUrl, owner, exhibitionId, exhibitor.participationId)).status, 200);
  }
  const stalls = [];
  for (let i = 0; i < 2; i += 1) stalls.push((await createStall(baseUrl, owner, exhibitionId)).body.stall.id as string);
  const [one, two] = exhibitors;
  const pick = (who: typeof one, stallId: string) => call<{ code?: string }>(who.token, "POST", `/exhibitor/participations/${who.participationId}/stall`, { stallId });
  const stallLine = (who: typeof one, participationId = who.participationId) => call<{ state: string }>(who.token, "POST", `/sale-line/stalls/${participationId}`, {});

  assert.equal((await pick(one, stalls[0])).body.code, "STALLS_NOT_OPEN");
  assert.equal((await stallLine(one)).body.state, "early");
  assert.equal((await stallLine(one, two.participationId)).status, 404, "another company's place is not theirs");

  await prisma.stall.update({ where: { id: stalls[1] }, data: { heldForId: two.participationId, heldUntil: null } });
  assert.equal((await stallLine(two)).body.state, "none");
  assert.equal((await pick(two, stalls[1])).status, 200, "a kept stall can be taken before the opening");

  await prisma.event.update({ where: { id: eventId! }, data: { stallBookingOpensAt: new Date(Date.now() - 1000) } });
  assert.equal((await pick(one, stalls[0])).body.code, "LINE_TURN");
  assert.equal((await stallLine(one)).body.state, "in");
  const taken = await pick(one, stalls[0]);
  assert.equal(taken.status, 200, taken.text);
});

test("the QR code of a ticket appears when the organizer said, and the email says when", async () => {
  process.env.SALE_LINE_TICKET_PLACES = "50";
  const { eventId, typeId } = await makeEvent("code", { entryCodeHours: 24, startDate: new Date(Date.now() + 5 * DAY), startTime: "10:00" });
  const [visitor] = await people("code", 1);
  const bought = await checkout(visitor, typeId);
  assert.equal(bought.status, 201, bought.text);
  const { id: ticketId } = await prisma.eventTicket.findFirstOrThrow({ where: { eventId } });
  for (const path of ["qr", "pdf"]) {
    const later = await call<{ error: { code: string } }>(visitor.token, "GET", `/event-tickets/${ticketId}/${path}`);
    assert.equal(later.status, 409);
    assert.equal(later.body.error.code, "ENTRY_CODE_LATER");
  }
  const detail = await call<{ ticket: { entryCodeOpensAt: string } }>(visitor.token, "GET", `/event-tickets/${ticketId}`);
  const day = new Date(Date.now() + 5 * DAY).toISOString().slice(0, 10);
  assert.equal(Date.parse(detail.body.ticket.entryCodeOpensAt), Date.parse(`${day}T10:00:00+05:30`) - DAY);
  const mine = await call<{ tickets: Array<{ id: string; entryCodeOpensAt: string | null }> }>(visitor.token, "GET", "/event-tickets/mine");
  assert.equal(mine.body.tickets.find((ticket) => ticket.id === ticketId)?.entryCodeOpensAt, detail.body.ticket.entryCodeOpensAt);
  assert.equal((await call(visitor.token, "POST", `/event-tickets/${ticketId}/resend`)).status, 409);
  const [mail] = await prisma.$queryRaw<Array<{ message: string }>>`SELECT payload->>'message' AS message FROM notification_intents WHERE idempotency_key = ${`event-tickets-confirmed:${bought.body.order!.id}`}`;
  assert.match(mail.message, /QR code appears in My tickets on/);
  assert.doesNotMatch(mail.message, /attached/);

  assert.equal((await call(owner, "PUT", `/organizer/sale-line/${eventId}`, { entryCodeHours: 5 })).status, 400);
  assert.equal((await call(owner, "PUT", `/organizer/sale-line/${eventId}`, { entryCodeHours: null })).status, 200);
  assert.equal((await call(visitor.token, "GET", `/event-tickets/${ticketId}/qr`)).status, 200);
});

test("only the organizer's own team can change how a sale runs", async () => {
  const { eventId } = await makeEvent("team");
  const [stranger] = await people("team", 1);
  assert.equal((await call(stranger.token, "PUT", `/organizer/sale-line/${eventId}`, { ticketLineEnabled: true })).status, 403);
  const other = await bootstrapOrganizer(baseUrl, "sale-line-other", ts);
  try {
    assert.equal((await call(other.token, "GET", `/organizer/sale-line/${eventId}`)).status, 404);
    assert.equal((await call(other.token, "PUT", `/organizer/sale-line/${eventId}`, { ticketLineEnabled: true })).status, 404);
  } finally {
    await cleanupOrganizers([other.organizerId]);
  }
});
