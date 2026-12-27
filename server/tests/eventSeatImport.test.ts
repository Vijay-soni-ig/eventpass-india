import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** Seats read from a seating plan, things that stand in the way, and photos of the view. */

const ts = Date.now();
const tickets = "/api/organizer/event-tickets";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let baseUrl: string;
let stop: () => Promise<void>;
let owner: { token: string; organizerId: string };
let other: { token: string; organizerId: string };
let eventId = "";
let stalls = "";
let balcony = "";

interface Photo { id: string; section: string; row: string | null; url: string; aspect: number }
interface Layout { stageLabel: string; stageX: number; obstacles: Array<{ id: string; kind: string }>; photos: Photo[] }

const call = (method: string, url: string, body?: unknown, token = owner.token) =>
  fetch(`${baseUrl}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const row = (name: string, count: number, y: number) => ({ row: name, seats: Array.from({ length: count }, (_, i) => [String(i + 1), i, 100 + i * 34, y]) });
const importSeats = (groups: unknown[], more: Record<string, unknown> = {}, token = owner.token) => call("POST", `${tickets}/seats/import`, { eventId, groups, ...more }, token);
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

const addType = async (name: string, event = eventId) =>
  ((await (await call("POST", tickets, { eventId: event, name, price: 500, capacity: 10, maxPerOrder: 6 })).json()) as { ticket: { id: string } }).ticket.id;

const uploadPhoto = (fields: Record<string, string>, options: { token?: string; bytes?: Uint8Array; type?: string } = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("photo", new Blob([options.bytes ?? PNG], { type: options.type ?? "image/png" }), "photo.png");
  return fetch(`${baseUrl}${tickets}/seat-photos?eventId=${eventId}`, { method: "POST", headers: { Authorization: `Bearer ${options.token ?? owner.token}` }, body: form });
};
const photoFile = (url: string) => path.join(__dirname, "..", "uploads", "seat-photos", path.basename(url));

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `seat-import-owner-${ts}`, ts);
  other = await bootstrapOrganizer(baseUrl, `seat-import-other-${ts}`, ts);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const day = new Date(Date.now() + 86400000 * 20).toISOString().slice(0, 10);
  const created = await call("POST", "/api/events", { eventType: "CONFERENCE", title: `Imported hall ${ts}`, startDate: day, endDate: day, venue: "Town Hall", city: "Pune", visibility: "public" });
  assert.equal(created.status, 201, await created.clone().text());
  eventId = ((await created.json()) as { event: { id: string } }).event.id;
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId, moduleType: "TICKETING" } }, create: { eventId, moduleType: "TICKETING", enabled: true }, update: { enabled: true } });
  stalls = await addType("Stalls");
  balcony = await addType("Balcony");
});

after(async () => {
  try {
    await prisma.eventTicketReservation.deleteMany({ where: { eventId } });
    await cleanupOrganizers([owner.organizerId, other.organizerId]);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("a plan's seats are created at their own places, with the stage and the capacity of each ticket type", async () => {
  const res = await importSeats([
    { ticketTypeId: stalls, section: "Stalls", rows: [row("A", 12, 200), row("B", 14, 240)] },
    { ticketTypeId: balcony, section: "Balcony", rows: [row("A", 8, 500)] },
  ], { stage: { stageLabel: "Main stage", stageX: 200, stageY: 20, stageWidth: 400, stageHeight: 80 } });
  assert.equal(res.status, 201, await res.clone().text());
  assert.deepEqual(await res.json(), { created: 34 });
  const seat = await prisma.eventSeat.findFirstOrThrow({ where: { eventId, section: "Stalls", row: "B", number: "3" } });
  assert.deepEqual([seat.x, seat.y, seat.position, seat.eventTicketTypeId], [168, 240, 2, stalls]);
  const types = await prisma.eventTicketType.findMany({ where: { id: { in: [stalls, balcony] } }, select: { id: true, capacity: true } });
  assert.deepEqual(new Map(types.map((type) => [type.id, type.capacity])), new Map([[stalls, 26], [balcony, 8]]));
  assert.equal((await prisma.eventSeatLayout.findUniqueOrThrow({ where: { eventId } })).stageLabel, "Main stage");
  assert.equal(await prisma.auditLog.count({ where: { entityId: eventId, action: "event.seats_imported" } }), 1);
});

test("a seat that is there already, or twice in the plan, stops the whole import", async () => {
  const before = await prisma.eventSeat.count({ where: { eventId } });
  const again = await importSeats([{ ticketTypeId: stalls, section: "Stalls", rows: [row("C", 5, 300), row("A", 3, 200)] }]);
  assert.equal(again.status, 409);
  assert.match(await errorOf(again), /Stalls, row A, seat \d already exists/);
  const twice = await importSeats([{ ticketTypeId: stalls, section: "Side", rows: [row("A", 3, 200)] }, { ticketTypeId: balcony, section: "Side", rows: [row("A", 2, 300)] }]);
  assert.equal(twice.status, 400);
  assert.match(await errorOf(twice), /Side, row A has seat 1 twice/);
  assert.equal(await prisma.eventSeat.count({ where: { eventId } }), before);
});

test("two people importing the same plan at once make its seats once", async () => {
  const groups = [{ ticketTypeId: stalls, section: "Race", rows: [row("A", 40, 700)] }];
  const answers = await Promise.all([importSeats(groups), importSeats(groups)]);
  assert.deepEqual(answers.map((res) => res.status).sort(), [201, 409]);
  assert.equal(await prisma.eventSeat.count({ where: { eventId, section: "Race" } }), 40);
});

test("a hall that is too large, unnamed or broken is refused", async () => {
  const large = Array.from({ length: 26 }, (_, i) => row(`R${i}`, 200, i * 30));
  const tooMany = await importSeats([{ ticketTypeId: stalls, section: "Huge", rows: large }]);
  assert.equal(tooMany.status, 400);
  assert.match(await errorOf(tooMany), /at most 5000 seats/);
  for (const groups of [[], [{ ticketTypeId: stalls, section: " ", rows: [row("A", 2, 0)] }], [{ ticketTypeId: stalls, section: "X", rows: [{ row: "A", seats: [["1", 0, "left", 0]] }] }], [{ ticketTypeId: stalls, section: "X", rows: [{ row: "", seats: [["1", 0, 1, 0]] }] }]]) {
    assert.equal((await importSeats(groups)).status, 400);
  }
});

test("only the event's own organizer can import, and only into its own ticket types", async () => {
  const groups = [{ ticketTypeId: stalls, section: "Other", rows: [row("A", 2, 900)] }];
  assert.equal((await importSeats(groups, {}, other.token)).status, 404);
  assert.equal((await fetch(`${baseUrl}${tickets}/seats/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId, groups }) })).status, 401);
  assert.equal((await importSeats([{ ...groups[0], ticketTypeId: randomUUID() }])).status, 404);
  assert.equal(await prisma.eventSeat.count({ where: { eventId, section: "Other" } }), 0);
});

test("a ticket type that sold without seats cannot get them from a plan", async () => {
  const standing = await addType("Standing");
  const user = await prisma.organizerMembership.findFirstOrThrow({ where: { organizerId: owner.organizerId }, select: { userId: true } });
  await prisma.eventTicketReservation.create({ data: { eventId, eventTicketTypeId: standing, userId: user.userId, attendeeName: "Early Buyer", attendeeEmail: "early@example.com", unitPrice: 500, quantity: 1, status: "ACTIVE", expiresAt: new Date(Date.now() + 60_000) } });
  const res = await importSeats([{ ticketTypeId: standing, section: "Floor", rows: [row("A", 2, 900)] }]);
  assert.equal(res.status, 409);
  assert.match(await errorOf(res), /Standing already sold without seats/);
});

test("pillars and rails are saved as one list, checked, and copied with the event", async () => {
  const pillar = { id: randomUUID(), kind: "pillar", x: 300, y: 220, width: 30, depth: 30, turn: 15, bottom: 0, height: 5 };
  const saved = await call("PUT", `${tickets}/seat-layout`, { eventId, obstacles: [pillar] });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.deepEqual(((await saved.json()) as { layout: Layout }).layout.obstacles, [pillar]);
  // Saving something else leaves them alone.
  const label = await call("PUT", `${tickets}/seat-layout`, { eventId, stageLabel: "Stage" });
  assert.equal(((await label.json()) as { layout: Layout }).layout.obstacles.length, 1);
  for (const wrong of [{ ...pillar, height: 99 }, { ...pillar, kind: "tree" }, { ...pillar, width: 0 }, { ...pillar, id: "1" }]) {
    assert.equal((await call("PUT", `${tickets}/seat-layout`, { eventId, obstacles: [wrong] })).status, 400);
  }
  assert.equal((await call("PUT", `${tickets}/seat-layout`, { eventId, obstacles: Array.from({ length: 61 }, () => ({ ...pillar, id: randomUUID() })) })).status, 400);
});

test("photos of the view are kept, copied and removed with their file", async () => {
  const added = await uploadPhoto({ section: "Stalls", row: "B", aspect: "1.5" });
  assert.equal(added.status, 201, await added.clone().text());
  const [photo] = ((await added.json()) as { layout: Layout }).layout.photos;
  assert.deepEqual([photo.section, photo.row, photo.aspect], ["Stalls", "B", 1.5]);
  assert.ok(fs.existsSync(photoFile(photo.url)));

  const copy = await call("POST", `/api/events/${eventId}/duplicate`);
  if (copy.status === 201) {
    const copied = await prisma.eventSeatLayout.findFirstOrThrow({ where: { event: { organizerId: owner.organizerId }, eventId: { not: eventId } } });
    assert.equal((copied.photos as unknown as Photo[])[0].url, photo.url);
    assert.equal((copied.obstacles as unknown[]).length, 1);
    // The copy still shows the photo, so its file stays when the first event drops it.
    assert.equal((await call("DELETE", `${tickets}/seat-photos/${photo.id}?eventId=${eventId}`)).status, 200);
    assert.ok(fs.existsSync(photoFile(photo.url)));
    assert.equal((await call("DELETE", `${tickets}/seat-photos/${photo.id}?eventId=${copied.eventId}`)).status, 200);
  } else assert.fail(`copy failed: ${await copy.text()}`);
  assert.ok(!fs.existsSync(photoFile(photo.url)));
  assert.equal((await call("DELETE", `${tickets}/seat-photos/${photo.id}?eventId=${eventId}`)).status, 404);
});

test("photos of a place that does not exist, files that are no photo and strangers are refused", async () => {
  const folder = path.join(__dirname, "..", "uploads", "seat-photos");
  const before = fs.readdirSync(folder).length;
  assert.equal((await uploadPhoto({ section: "Nowhere", aspect: "1.5" })).status, 400);
  assert.equal((await uploadPhoto({ section: "Stalls", row: "ZZ", aspect: "1.5" })).status, 400);
  assert.equal((await uploadPhoto({ section: "Stalls", aspect: "20" })).status, 400);
  assert.equal((await uploadPhoto({ section: "Stalls", aspect: "1.5" }, { bytes: Buffer.from("<svg onload=alert(1)>") })).status, 400);
  assert.equal((await uploadPhoto({ section: "Stalls", aspect: "1.5" }, { token: other.token })).status, 404);
  assert.equal(fs.readdirSync(folder).length, before);
});

test("a hall keeps at most 30 photos", async () => {
  const photos = Array.from({ length: 30 }, () => ({ id: randomUUID(), section: "Stalls", row: null, url: "/uploads/seat-photos/none.png", aspect: 1.5 }));
  await prisma.eventSeatLayout.update({ where: { eventId }, data: { photos } });
  assert.equal((await uploadPhoto({ section: "Stalls", aspect: "1.5" })).status, 409);
});

test("visitors get the pillars and photos once the view is switched on", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED", visibility: "public" } });
  await prisma.eventSeatLayout.update({ where: { eventId }, data: { photos: [{ id: randomUUID(), section: "Stalls", row: "B", url: "/uploads/seat-photos/a.png", aspect: 1.5 }] } });
  const publicLayout = async () => {
    const res = await fetch(`${baseUrl}/api/public/events/${eventId}/seats`);
    assert.equal(res.status, 200, await res.clone().text());
    return ((await res.json()) as { layout: Layout & { plan?: unknown } }).layout;
  };
  // Nothing of it before the organizer shows the view to buyers.
  const hidden = await publicLayout();
  assert.deepEqual([hidden.obstacles, hidden.photos], [[], []]);
  await prisma.eventSeatLayout.update({ where: { eventId }, data: { seatViewEnabled: true } });
  const layout = await publicLayout();
  assert.equal(layout.photos.length, 1);
  assert.equal(layout.obstacles.length, 1);
  assert.equal(layout.plan, undefined);
});
