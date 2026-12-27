import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { SEAT_STATE_MS } from "../src/lib/publicSeatMap";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** What a buyer who is choosing seats hears every few seconds: which seats are free, and when the hall itself has changed. */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let owner: { token: string; organizerId: string };
let visitorToken = "";
let eventId = "";
const types: Record<string, string> = {};
const visitorEmail = `seat-state-visitor-${ts}@example.com`;

const headers = (token?: string) => ({ "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) });
interface Seat { id: string; ticketTypeId: string; section: string; number: string; state: string }
const map = async () => (await (await fetch(`${baseUrl}/api/public/events/${eventId}/seats`)).json()) as { version: string; seats: Seat[] };
const state = () => fetch(`${baseUrl}/api/public/events/${eventId}/seats/state`);
const stateBody = async () => (await (await state()).json()) as { version: string; states: string };
/** One answer serves everyone for a moment, so a test waits it out. */
const later = () => new Promise((resolve) => setTimeout(resolve, SEAT_STATE_MS + 100));
const letters = (seats: Seat[]) => seats.map((seat) => ({ available: "a", taken: "t", blocked: "b" })[seat.state]).join("");

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `seat-state-owner-${ts}`, ts);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const signup = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `seat-state-${ts}` }, body: JSON.stringify({ email: visitorEmail, password: "TestPassword123!", fullName: "Seat State Visitor", userType: "visitor" }) });
  visitorToken = ((await signup.json()) as { token: string }).token;
  const day = new Date(Date.now() + 86400000 * 20).toISOString().slice(0, 10);
  const created = await fetch(`${baseUrl}/api/events`, { method: "POST", headers: headers(owner.token), body: JSON.stringify({ eventType: "CONFERENCE", title: `Seat state ${ts}`, startDate: day, endDate: day, venue: "Town Hall", city: "Ahmedabad", visibility: "public" }) });
  assert.equal(created.status, 201, await created.clone().text());
  eventId = ((await created.json()) as { event: { id: string } }).event.id;
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId, moduleType: "TICKETING" } }, create: { eventId, moduleType: "TICKETING", enabled: true }, update: { enabled: true } });
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  for (const name of ["Front", "Back"]) {
    types[name] = (await prisma.eventTicketType.create({ data: { eventId, name, capacity: 1, maxPerOrder: 4, price: 0, status: "ACTIVE" } })).id;
    const made = await fetch(`${baseUrl}/api/organizer/event-tickets/${types[name]}/seats/generate`, { method: "POST", headers: headers(owner.token), body: JSON.stringify({ section: "Hall", rows: [{ row: name === "Front" ? "A" : "B", count: 4 }] }) });
    assert.equal(made.status, 201, await made.clone().text());
  }
});

after(async () => {
  try {
    await cleanupOrganizers([owner.organizerId]);
    await prisma.user.deleteMany({ where: { email: visitorEmail } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("the short answer says the same as the full map, seat by seat, and follows a sale over two prices", async () => {
  const before = await map();
  assert.equal(before.seats.length, 8);
  const first = await stateBody();
  assert.deepEqual(first, { version: before.version, states: "aaaaaaaa" });
  assert.deepEqual(Object.keys(first).sort(), ["states", "version"], "nothing about who holds a seat");

  const pick = (type: string, number: string) => before.seats.find((seat) => seat.ticketTypeId === types[type] && seat.number === number)!.id;
  const order = await fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
    method: "POST", headers: { ...headers(visitorToken), "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({
      lines: [
        { eventTicketTypeId: types.Front, quantity: 2, seatIds: [pick("Front", "2"), pick("Front", "3")] },
        { eventTicketTypeId: types.Back, quantity: 1, seatIds: [pick("Back", "1")] },
      ],
      attendeeName: "Seat State Visitor", attendeeEmail: visitorEmail,
    }),
  });
  assert.equal(order.status, 201, await order.clone().text());
  await later();
  const sold = await map();
  const after = await stateBody();
  assert.equal(after.states, letters(sold.seats));
  assert.equal([...after.states].filter((letter) => letter === "t").length, 3);
  assert.equal(after.version, before.version, "a sale does not make buyers load the whole hall again");
});

test("someone who has just loaded the hall never hears an older state than the map shows", async () => {
  await later();
  const before = await map();
  await stateBody();
  const free = before.seats.find((seat) => seat.state === "available")!;
  await prisma.eventSeat.update({ where: { id: free.id }, data: { blocked: true } });
  const now = await map();
  assert.equal(now.seats[before.seats.indexOf(free)].state, "blocked");
  assert.equal((await stateBody()).states, letters(now.seats));
  await prisma.eventSeat.update({ where: { id: free.id }, data: { blocked: false } });
  await later();
});

test("a changed hall gets another version, and a seat off sale is told apart from a taken one", async () => {
  const before = await map();
  const free = before.seats.find((seat) => seat.state === "available")!;
  await prisma.eventSeat.update({ where: { id: free.id }, data: { blocked: true } });
  await later();
  const blocked = await stateBody();
  assert.equal(blocked.version, before.version);
  assert.equal(blocked.states[before.seats.indexOf(free)], "b");
  await prisma.eventSeat.update({ where: { id: free.id }, data: { limitedView: true } });
  await later();
  assert.notEqual((await stateBody()).version, before.version);
  assert.equal((await stateBody()).version, (await map()).version);
});

test("everyone asking in the same moment gets one answer", async () => {
  await later();
  const answers = await Promise.all(Array.from({ length: 20 }, () => stateBody()));
  assert.equal(new Set(answers.map((answer) => JSON.stringify(answer))).size, 1);
});

test("an event that is not public has no seats to tell about, and neither has one that does not exist", async () => {
  await later();
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "private" } });
  assert.equal((await state()).status, 404);
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "public" } });
  await later();
  assert.equal((await state()).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/public/events/00000000-0000-4000-8000-000000000000/seats/state`)).status, 404);
});
