import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** Halls an organizer keeps and uses again, and where a ticket's seat is in the hall. */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let owner: { token: string; organizerId: string };
let other: { token: string; organizerId: string };
const emails = ["buyer", "friend"].map((who) => `saved-hall-${who}-${ts}@example.com`);
const visitors: Array<{ token: string; id: string }> = [];
let source = "";
let gold = "";
let balcony = "";
let hallId = "";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const tickets = "/api/organizer/event-tickets";
const halls = "/api/organizer/saved-halls";

interface Hall { id: string; name: string; seatCount: number; bands: Array<{ name: string; price: number; seats: number; sections: string[] }> }

async function call<T = Record<string, unknown>>(method: string, url: string, status: number, body?: unknown, token = owner.token, extra: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${baseUrl}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  assert.equal(res.status, status, `${method} ${url}: ${text}`);
  return (text ? JSON.parse(text) : {}) as T;
}

async function makeEvent(token = owner.token) {
  const day = new Date(Date.now() + 86400000 * 20).toISOString().slice(0, 10);
  const { event } = await call<{ event: { id: string } }>("POST", "/api/events", 201, { eventType: "CONFERENCE", title: `Saved hall ${ts}`, startDate: day, endDate: day, venue: "Town Hall", city: "Ahmedabad", visibility: "public" }, token);
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId: event.id, moduleType: "TICKETING" } }, create: { eventId: event.id, moduleType: "TICKETING", enabled: true }, update: { enabled: true } });
  return event.id;
}
// In the order they are made: two made within a millisecond would otherwise come in any order.
let typesMade = 0;
const makeType = async (eventId: string, name: string, price = 0) => (await prisma.eventTicketType.create({ data: { eventId, name, capacity: 5, maxPerOrder: 4, price, status: "ACTIVE", sortOrder: (typesMade += 1) } })).id;

async function upload(kind: "seat-plan" | "seat-photos", fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append(kind === "seat-plan" ? "plan" : "photo", new Blob([PNG], { type: "image/png" }), "a.png");
  const res = await fetch(`${baseUrl}${tickets}/${kind}?eventId=${source}`, { method: "POST", headers: { Authorization: `Bearer ${owner.token}` }, body: form });
  assert.equal(res.status, 201, await res.clone().text());
}
const fileThere = (folder: string, url: string) => fs.existsSync(path.join(__dirname, "..", "uploads", folder, path.basename(url)));
/** A hall without anything that belongs to one event. */
const shape = async (eventId: string) => {
  const seats = await prisma.eventSeat.findMany({ where: { eventId }, orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }], include: { companionOf: true } });
  return seats.map((s) => [s.section, s.row, s.number, s.position, s.x, s.y, s.accessible, s.blocked, s.limitedView, s.companionOf && s.companionOf.eventId === eventId ? s.companionOf.number : null]);
};

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `saved-hall-owner-${ts}`, ts);
  other = await bootstrapOrganizer(baseUrl, `saved-hall-other-${ts}`, ts);
  await setSubscription(owner.organizerId, "enterprise", "active");
  await setSubscription(other.organizerId, "enterprise", "active");
  for (const email of emails) {
    const signup = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": email }, body: JSON.stringify({ email, password: "TestPassword123!", fullName: "Hall Visitor", userType: "visitor" }) });
    visitors.push({ token: ((await signup.json()) as { token: string }).token, id: (await prisma.user.findUniqueOrThrow({ where: { email } })).id });
  }
  source = await makeEvent();
  await prisma.event.update({ where: { id: source }, data: { status: "PUBLISHED" } });
  gold = await makeType(source, "Gold");
  balcony = await makeType(source, "Balcony");
  await call("POST", `${tickets}/${gold}/seats/generate`, 201, { section: "Stalls", rows: [{ row: "A", count: 6 }, { row: "B", count: 6 }], accessibleSeatsPerRow: 1, companionSeats: true, layout: { originX: 500, originY: 200, aisleAfter: [3] } });
  await call("POST", `${tickets}/${balcony}/seats/generate`, 201, { section: "Circle", rows: [{ row: "C", count: 4 }] });
  await call("PUT", `${tickets}/seat-layout`, 200, { eventId: source, stageLabel: "Main stage", stageWidth: 420, stageWidthMetres: 10, seatViewEnabled: true, sectionHeights: { Stalls: { floor: 0, step: 0.1 }, Circle: { floor: 4, step: 0.4 } } });
  await upload("seat-plan", { aspect: "1.5" });
  await upload("seat-photos", { section: "Stalls", aspect: "1.5" });
  await upload("seat-photos", { section: "Circle", aspect: "1.5" });
  const last = await prisma.eventSeat.findFirstOrThrow({ where: { eventId: source, section: "Circle", number: "4" } });
  await call("POST", `${tickets}/${balcony}/seats/block`, 200, { seatIds: [last.id], blocked: true });
  await call("POST", `${tickets}/${balcony}/seats/limited-view`, 200, { seatIds: [last.id], limitedView: true });
});

after(async () => {
  try {
    await cleanupOrganizers([owner.organizerId, other.organizerId]);
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("the ticket shows its holder where the seat is, and nobody else", async () => {
  const row = await prisma.eventSeat.findMany({ where: { eventId: source, section: "Stalls", row: "B" }, orderBy: { position: "asc" } });
  const seatIds = [row[4].id, row[5].id];
  const bought = await call<{ order: { id: string } }>("POST", "/api/event-ticket-orders/checkout", 201, { attendeeName: "Hall Buyer", attendeeEmail: emails[0], lines: [{ eventTicketTypeId: gold, quantity: 2, seatIds }] }, visitors[0].token, { "Idempotency-Key": crypto.randomUUID() });
  const issued = await prisma.eventTicket.findMany({ where: { eventTicketOrderId: bought.order.id }, include: { seats: true } });
  assert.equal(issued.length, 2);
  const [first, second] = [seatIds[0], seatIds[1]].map((id) => issued.find((ticket) => ticket.seats[0]?.id === id)!);

  type Answer = { seat: null | { seatId: string; label: string; directions: string[]; alsoMine: string[]; seats: Array<Record<string, unknown>>; layout: { stageLabel: string; plan?: unknown } } };
  const { seat } = await call<Answer>("GET", `/api/event-tickets/${first.id}/seat`, 200, undefined, visitors[0].token);
  assert.equal(seat!.seatId, seatIds[0]);
  assert.equal(seat!.label, "Stalls, row B, seat 5");
  assert.deepEqual(seat!.directions, ["Row B is the last of the 2 rows of Stalls.", "Seat 5 is the 2nd seat from the right when you face the stage."]);
  assert.deepEqual(seat!.alsoMine, [seatIds[1]]);
  assert.equal(seat!.seats.length, 16);
  assert.equal(seat!.layout.stageLabel, "Main stage");
  assert.equal(seat!.layout.plan, undefined);
  // What is sold, held or kept off sale is not the holder's business.
  for (const key of ["state", "blocked", "ticketId", "heldByReservationId"]) assert.equal(key in seat!.seats[0], false, key);

  assert.deepEqual(await call("GET", `/api/event-tickets/${first.id}/seat`, 200, undefined, visitors[1].token), { seat: null });
  assert.deepEqual(await call("GET", `/api/event-tickets/${first.id}/seat`, 200, undefined, owner.token), { seat: null });
  assert.equal((await fetch(`${baseUrl}/api/event-tickets/${first.id}/seat`)).status, 401);

  // The PDF gets a second page with the hall.
  const pdf = Buffer.from(await (await fetch(`${baseUrl}/api/event-tickets/${first.id}/pdf`, { headers: { Authorization: `Bearer ${visitors[0].token}` } })).arrayBuffer()).toString("latin1");
  assert.match(pdf, /\/Count 2\b/);

  // A ticket given away is no longer the buyer's own seat, and the friend sees only theirs.
  await prisma.eventTicket.update({ where: { id: second.id }, data: { userId: visitors[1].id } });
  await prisma.user.update({ where: { id: visitors[1].id }, data: { emailVerifiedAt: new Date() } });
  assert.deepEqual((await call<Answer>("GET", `/api/event-tickets/${first.id}/seat`, 200, undefined, visitors[0].token)).seat!.alsoMine, []);
  assert.deepEqual((await call<Answer>("GET", `/api/event-tickets/${second.id}/seat`, 200, undefined, visitors[1].token)).seat!.alsoMine, []);
  // A ticket that no longer counts has no seat.
  await prisma.eventTicket.update({ where: { id: second.id }, data: { status: "CANCELLED" } });
  assert.deepEqual(await call("GET", `/api/event-tickets/${second.id}/seat`, 200, undefined, visitors[1].token), { seat: null });
});

test("a hall is saved under a name, once", async () => {
  const empty = await makeEvent();
  await call("POST", halls, 409, { eventId: empty, name: "Nothing" });
  await call("POST", halls, 400, { eventId: source, name: "  " });
  const { hall } = await call<{ hall: Hall }>("POST", halls, 201, { eventId: source, name: "Town Hall" });
  hallId = hall.id;
  assert.equal(hall.seatCount, 16);
  assert.deepEqual(hall.bands.map(({ name, price, seats, sections }) => ({ name, price, seats, sections })), [{ name: "Gold", price: 0, seats: 12, sections: ["Stalls"] }, { name: "Balcony", price: 0, seats: 4, sections: ["Circle"] }]);
  assert.equal((await call<{ code: string }>("POST", halls, 409, { eventId: source, name: "town hall" })).code, "HALL_NAME_TAKEN");
  const list = (await call<{ halls: Hall[] }>("GET", `${halls}?eventId=${empty}`, 200)).halls;
  assert.deepEqual(list.map((one) => one.name), ["Town Hall"]);
  assert.equal("seats" in list[0], false);
  assert.equal(await prisma.auditLog.count({ where: { action: "savedHall.created", entityId: hallId } }), 1);
});

test("the preview has every seat and no trace of buyers", async () => {
  const preview = await call<{ seats: Array<Record<string, unknown>>; layout: { stageLabel: string } }>("GET", `${halls}/${hallId}?eventId=${source}`, 200);
  assert.equal(preview.seats.length, 16);
  assert.equal(preview.layout.stageLabel, "Main stage");
  assert.deepEqual(preview.seats.filter((seat) => seat.state !== "available").map((seat) => [seat.section, seat.number]), [["Circle", "4"]]);
});

test("another organizer can't see, use, rename or delete it", async () => {
  const theirs = await makeEvent(other.token);
  assert.deepEqual(await call("GET", `${halls}?eventId=${theirs}`, 200, undefined, other.token), { halls: [] });
  await call("GET", `${halls}/${hallId}?eventId=${theirs}`, 404, undefined, other.token);
  await call("POST", `${halls}/${hallId}/apply`, 404, { eventId: theirs, bands: [{ band: 0, newTicket: { name: "Gold", price: 0 } }] }, other.token);
  await call("PATCH", `${halls}/${hallId}`, 404, { eventId: theirs, name: "Mine now" }, other.token);
  await call("DELETE", `${halls}/${hallId}?eventId=${theirs}`, 404, undefined, other.token);
  await call("POST", halls, 404, { eventId: theirs, name: "Copy", replaceId: hallId }, other.token);
  // Nor by naming the owner's event.
  await call("GET", `${halls}?eventId=${source}`, 404, undefined, other.token);
  await call("POST", halls, 404, { eventId: source, name: "Stolen" }, other.token);
  await call("GET", `${halls}?eventId=${source}`, 403, undefined, visitors[0].token);
  assert.equal((await fetch(`${baseUrl}${halls}?eventId=${source}`)).status, 401);
});

test("a new event gets the whole hall in one step, with its tickets made on the way", async () => {
  const event = await makeEvent();
  const mine = await makeType(event, "Premium", 900);
  const done = await call("POST", `${halls}/${hallId}/apply`, 201, { eventId: event, bands: [{ band: 0, ticketTypeId: mine }, { band: 1, newTicket: { name: "Upstairs", price: 250.5 } }] });
  assert.deepEqual(done, { created: 16, newTickets: 1 });
  assert.deepEqual(await shape(event), await shape(source));
  const types = await prisma.eventTicketType.findMany({ where: { eventId: event }, orderBy: { sortOrder: "asc" } });
  // One seat of the balcony is off sale, so three can be sold and an order can't ask for more.
  assert.deepEqual(types.map((type) => [type.name, Number(type.price), type.capacity, type.maxPerOrder]), [["Premium", 900, 12, 4], ["Upstairs", 250.5, 3, 3]]);
  assert.equal(await prisma.eventSeat.count({ where: { eventId: event, OR: [{ ticketId: { not: null } }, { heldByReservationId: { not: null } }] } }), 0);
  const [from, to] = await Promise.all([source, event].map((eventId) => prisma.eventSeatLayout.findUniqueOrThrow({ where: { eventId } })));
  const plain = ({ id: _id, eventId: _event, createdAt: _made, updatedAt: _changed, ...rest }: typeof from) => rest;
  assert.deepEqual(plain(to), plain(from));

  await call("POST", `${halls}/${hallId}/apply`, 409, { eventId: event, bands: [{ band: 0, ticketTypeId: mine }] });
  assert.equal(await prisma.eventSeat.count({ where: { eventId: event } }), 16);
});

test("a part that isn't needed stays out, with its heights and photos", async () => {
  const event = await makeEvent();
  await call("POST", `${halls}/${hallId}/apply`, 201, { eventId: event, bands: [{ band: 0, newTicket: { name: "Gold", price: 0 } }] });
  const layout = await prisma.eventSeatLayout.findUniqueOrThrow({ where: { eventId: event } });
  assert.deepEqual(Object.keys(layout.sectionHeights as object), ["Stalls"]);
  assert.deepEqual((layout.photos as Array<{ section: string }>).map((photo) => photo.section), ["Stalls"]);
  assert.equal(await prisma.eventSeat.count({ where: { eventId: event } }), 12);
});

test("a hall that can't be used changes nothing", async () => {
  const event = await makeEvent();
  const plain = await makeType(event, "Entry");
  const bad = async (status: number, bands: unknown[], id = event) => {
    await call("POST", `${halls}/${hallId}/apply`, status, { eventId: id, bands });
    assert.equal(await prisma.eventSeat.count({ where: { eventId: id } }), 0);
    assert.equal(await prisma.eventTicketType.count({ where: { eventId: event } }), 1);
  };
  await bad(400, []);
  await bad(400, [{ band: 7, ticketTypeId: plain }]);
  await bad(400, [{ band: 0, ticketTypeId: plain }, { band: 0, newTicket: { name: "Again", price: 1 } }]);
  await bad(400, [{ band: 0, newTicket: { name: "Fine", price: -1 } }]);
  await bad(409, [{ band: 0, newTicket: { name: "ENTRY", price: 0 } }]);
  await bad(409, [{ band: 0, newTicket: { name: "Same", price: 0 } }, { band: 1, newTicket: { name: "same", price: 0 } }]);
  // A ticket of another event, the second band after a first one that was fine.
  await bad(404, [{ band: 0, newTicket: { name: "Fine", price: 0 } }, { band: 1, ticketTypeId: gold }]);
  // Entry sold without seats, so its buyers have none.
  await prisma.eventTicketReservation.create({ data: { eventId: event, eventTicketTypeId: plain, userId: visitors[0].id, quantity: 1, unitPrice: 0, attendeeName: "Earlier Buyer", attendeeEmail: emails[0], status: "EXPIRED", expiresAt: new Date() } });
  await bad(409, [{ band: 0, ticketTypeId: plain }]);
  await prisma.event.update({ where: { id: event }, data: { status: "CANCELLED" } });
  await bad(409, [{ band: 0, newTicket: { name: "Late", price: 0 } }]);
});

test("two people using the hall at once make one hall", async () => {
  const event = await makeEvent();
  const go = (name: string) => fetch(`${baseUrl}${halls}/${hallId}/apply`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` }, body: JSON.stringify({ eventId: event, bands: [{ band: 0, newTicket: { name, price: 0 } }] }) }).then((res) => res.status);
  assert.deepEqual((await Promise.all([go("One"), go("Two")])).sort(), [201, 409]);
  assert.equal(await prisma.eventSeat.count({ where: { eventId: event } }), 12);
  assert.equal(await prisma.eventTicketType.count({ where: { eventId: event } }), 1);
});

test("renamed, replaced and deleted; the pictures stay while anything shows them", async () => {
  await call("PATCH", `${halls}/${hallId}`, 200, { eventId: source, name: "TOWN hall" });
  const { hall: second } = await call<{ hall: Hall }>("POST", halls, 201, { eventId: source, name: "Second" });
  await call("PATCH", `${halls}/${second.id}`, 409, { eventId: source, name: "Town Hall" });
  const layout = await prisma.eventSeatLayout.findUniqueOrThrow({ where: { eventId: source } });
  const plan = layout.planUrl!;
  const photo = (layout.photos as Array<{ id: string; url: string; section: string }>).find((one) => one.section === "Circle")!;

  // Every event lets go of the plan and the photo; the saved halls still have them.
  await prisma.eventSeatLayout.updateMany({ where: { planUrl: plan, eventId: { not: source } }, data: { planUrl: null, photos: [] } });
  await call("DELETE", `${tickets}/seat-plan?eventId=${source}`, 200);
  await call("DELETE", `${tickets}/seat-photos/${photo.id}?eventId=${source}`, 200);
  assert.ok(fileThere("seating-plans", plan) && fileThere("seat-photos", photo.url));

  // Saving over a hall takes the event as it is now.
  const { hall: replaced } = await call<{ hall: Hall }>("POST", halls, 200, { eventId: source, name: "Town Hall", replaceId: hallId });
  assert.equal(replaced.id, hallId);
  assert.equal((await prisma.savedHall.findUniqueOrThrow({ where: { id: hallId } })).planUrl, null);
  assert.ok(fileThere("seating-plans", plan), "the second hall still shows it");

  const seatsBefore = await prisma.eventSeat.count({ where: { event: { organizerId: owner.organizerId } } });
  await call("DELETE", `${halls}/${second.id}?eventId=${source}`, 204);
  assert.ok(!fileThere("seating-plans", plan) && !fileThere("seat-photos", photo.url));
  await call("DELETE", `${halls}/${second.id}?eventId=${source}`, 404);
  assert.equal(await prisma.eventSeat.count({ where: { event: { organizerId: owner.organizerId } } }), seatsBefore);
});

test("the largest hall is saved and used in good time", async () => {
  const big = await makeEvent();
  const type = await makeType(big, "All");
  await prisma.eventSeat.createMany({ data: Array.from({ length: 5000 }, (_, i) => ({ eventId: big, eventTicketTypeId: type, section: "Hall", row: `R${Math.floor(i / 50)}`, number: String((i % 50) + 1), position: i % 50, x: (i % 50) * 36, y: Math.floor(i / 50) * 44 + 200 })) });
  const { hall } = await call<{ hall: Hall }>("POST", halls, 201, { eventId: big, name: "Arena" });
  const event = await makeEvent();
  const started = Date.now();
  await call("POST", `${halls}/${hall.id}/apply`, 201, { eventId: event, bands: [{ band: 0, newTicket: { name: "All", price: 0 } }] });
  assert.ok(Date.now() - started < 4000, `${Date.now() - started} ms`);
  assert.equal(await prisma.eventSeat.count({ where: { eventId: event } }), 5000);
});
