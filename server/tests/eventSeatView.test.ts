import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** The hall behind the view from a seat: heights, the seating plan, limited-view marks, turning sections, copying a hall. */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let owner: { token: string; organizerId: string };
let other: { token: string; organizerId: string };
const visitorEmail = `seat-view-visitor-${ts}@example.com`;
let visitorToken = "";
let eventId = "";
let typeId = "";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const headers = (token?: string) => ({ "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) });
const tickets = "/api/organizer/event-tickets";

interface Layout {
  stageLabel: string; stageX: number; stageWidth: number; seatViewEnabled: boolean; stageElevation: number; stageWidthMetres: number | null;
  sectionHeights: Record<string, { floor: number; step: number }>;
  plan?: { url: string; x: number; y: number; width: number; aspect: number; opacity: number } | null;
}

const call = (method: string, url: string, body?: unknown, token: string | undefined = owner.token) =>
  fetch(`${baseUrl}${url}`, { method, headers: headers(token), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

async function saveLayout(body: Record<string, unknown>, status = 200): Promise<Layout> {
  const res = await call("PUT", `${tickets}/seat-layout`, { eventId, ...body });
  assert.equal(res.status, status, await res.clone().text());
  return ((await res.json()) as { layout: Layout }).layout;
}

function uploadPlan(options: { token?: string; bytes?: Uint8Array; type?: string; aspect?: string; event?: string } = {}) {
  const form = new FormData();
  form.append("aspect", options.aspect ?? "1.5");
  form.append("plan", new Blob([options.bytes ?? PNG], { type: options.type ?? "image/png" }), "plan.png");
  return fetch(`${baseUrl}${tickets}/seat-plan?eventId=${options.event ?? eventId}`, {
    method: "POST", headers: options.token === "" ? {} : { Authorization: `Bearer ${options.token ?? owner.token}` }, body: form,
  });
}

const planFile = (url: string) => path.join(__dirname, "..", "uploads", "seating-plans", path.basename(url));
const planFiles = () => fs.readdirSync(path.join(__dirname, "..", "uploads", "seating-plans")).length;
const seatsOf = (event: string) => prisma.eventSeat.findMany({ where: { eventId: event }, orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }] });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `seat-view-owner-${ts}`, ts);
  other = await bootstrapOrganizer(baseUrl, `seat-view-other-${ts}`, ts);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const signup = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `seat-view-${ts}` }, body: JSON.stringify({ email: visitorEmail, password: "TestPassword123!", fullName: "Seat View Visitor", userType: "visitor" }) });
  visitorToken = ((await signup.json()) as { token: string }).token;

  const day = new Date(Date.now() + 86400000 * 20).toISOString().slice(0, 10);
  const created = await call("POST", "/api/events", { eventType: "CONFERENCE", title: `Seat view ${ts}`, startDate: day, endDate: day, venue: "Town Hall", city: "Ahmedabad", visibility: "public" });
  assert.equal(created.status, 201, await created.clone().text());
  eventId = ((await created.json()) as { event: { id: string } }).event.id;
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId, moduleType: "TICKETING" } }, create: { eventId, moduleType: "TICKETING", enabled: true }, update: { enabled: true } });
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  typeId = (await prisma.eventTicketType.create({ data: { eventId, name: "Stalls", capacity: 1, maxPerOrder: 4, price: 0, status: "ACTIVE" } })).id;
});

after(async () => {
  try {
    await cleanupOrganizers([owner.organizerId, other.organizerId]);
    await prisma.user.deleteMany({ where: { email: visitorEmail } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("the view cannot be switched on for a hall without seats", async () => {
  const res = await call("PUT", `${tickets}/seat-layout`, { eventId, seatViewEnabled: true });
  assert.equal(res.status, 409);
  assert.match(((await res.json()) as { error: string }).error, /Add seats/);
  assert.equal(await prisma.eventSeatLayout.count({ where: { eventId } }), 0);

  const made = await call("POST", `${tickets}/${typeId}/seats/generate`, { section: "Stalls", rows: [{ row: "A", count: 4 }, { row: "B", count: 4 }], accessibleSeatsPerRow: 1, companionSeats: true, layout: { originX: 500, originY: 200 } });
  assert.equal(made.status, 201, await made.clone().text());
});

test("each part of the hall is saved on its own", async () => {
  await saveLayout({ stageLabel: "Main stage", stageX: 300, stageWidth: 400 });
  await saveLayout({ stageElevation: 1.2, stageWidthMetres: 12 });
  await saveLayout({ sectionHeights: { Stalls: { floor: 0, step: 0.1 } } });
  const layout = await saveLayout({ sectionHeights: { Balcony: { floor: 4.5, step: 0.35 } } });
  assert.equal(layout.stageLabel, "Main stage");
  assert.equal(layout.stageX, 300);
  assert.equal(layout.stageElevation, 1.2);
  assert.equal(layout.stageWidthMetres, 12);
  assert.deepEqual(layout.sectionHeights, { Stalls: { floor: 0, step: 0.1 }, Balcony: { floor: 4.5, step: 0.35 } });
  assert.equal(layout.seatViewEnabled, false);
  assert.equal((await saveLayout({ stageWidthMetres: null })).stageWidthMetres, null);
  await saveLayout({ stageWidthMetres: 12 });

  // Two people saving different sections at the same moment both keep their work.
  await Promise.all([
    saveLayout({ sectionHeights: { Left: { floor: 1, step: 0.2 } } }),
    saveLayout({ sectionHeights: { Right: { floor: 2, step: 0.3 } } }),
  ]);
  const both = await saveLayout({ stageElevation: 1 });
  assert.deepEqual(Object.keys(both.sectionHeights).sort(), ["Balcony", "Left", "Right", "Stalls"]);
});

test("heights that no hall has are refused", async () => {
  for (const body of [{ stageElevation: -1 }, { stageElevation: 50 }, { stageWidthMetres: 0 }, { sectionHeights: { Stalls: { floor: 100, step: 0 } } }, { sectionHeights: { Stalls: { floor: 0, step: 3 } } }, { sectionHeights: { Stalls: { floor: 0 } } }, { plan: { width: 1 } }, { plan: { opacity: 0 } }]) {
    const res = await call("PUT", `${tickets}/seat-layout`, { eventId, ...body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

test("visitors get the heights only as part of a hall that is switched on, and never the seating plan", async () => {
  const uploaded = await uploadPlan();
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const { layout } = (await uploaded.json()) as { layout: Layout };
  assert.ok(layout.plan);
  assert.equal(layout.plan.aspect, 1.5);
  assert.ok(fs.existsSync(planFile(layout.plan.url)));
  assert.equal((await fetch(`${baseUrl}${layout.plan.url}`)).status, 200, "the picture can be shown");

  await saveLayout({ seatViewEnabled: true });
  const pub = await fetch(`${baseUrl}/api/public/events/${eventId}/seats`);
  const text = await pub.text();
  const body = JSON.parse(text) as { layout: Layout };
  assert.equal(body.layout.seatViewEnabled, true);
  assert.deepEqual(body.layout.sectionHeights.Stalls, { floor: 0, step: 0.1 });
  assert.ok(!text.includes("seating-plans") && !("plan" in body.layout), "the plan stays with the organizer");
});

test("a plan is fitted, replaced and removed without touching a seat, and old files go away", async () => {
  const seats = await seatsOf(eventId);
  const fitted = await saveLayout({ plan: { x: -40, y: 25, width: 900, opacity: 35 } });
  assert.deepEqual({ ...fitted.plan, url: "" }, { url: "", x: -40, y: 25, width: 900, aspect: 1.5, opacity: 35 });

  const replaced = ((await (await uploadPlan({ aspect: "0.8" })).json()) as { layout: Layout }).layout;
  assert.notEqual(replaced.plan!.url, fitted.plan!.url);
  assert.equal(replaced.plan!.x, -40, "a new picture lies where the old one was fitted");
  assert.equal(replaced.plan!.aspect, 0.8);
  assert.ok(!fs.existsSync(planFile(fitted.plan!.url)), "the replaced file is deleted");

  const removed = await call("DELETE", `${tickets}/seat-plan?eventId=${eventId}`);
  assert.equal(removed.status, 200);
  assert.equal(((await removed.json()) as { layout: Layout }).layout.plan, null);
  assert.ok(!fs.existsSync(planFile(replaced.plan!.url)));
  assert.equal((await call("DELETE", `${tickets}/seat-plan?eventId=${eventId}`)).status, 200, "removing twice is no error");
  assert.deepEqual(await seatsOf(eventId), seats);
});

test("files that are not a plan picture are refused and not kept", async () => {
  const count = planFiles();
  const cases: Array<[string, Response]> = [
    ["a text file", await uploadPlan({ type: "text/plain", bytes: Buffer.from("hello") })],
    ["a text file called PNG", await uploadPlan({ bytes: Buffer.from("not a picture") })],
    ["an SVG", await uploadPlan({ type: "image/svg+xml", bytes: Buffer.from("<svg onload='x'/>") })],
    ["more than 5 MB", await uploadPlan({ bytes: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 1)]) })],
    ["a strip", await uploadPlan({ aspect: "50" })],
    ["no shape", await uploadPlan({ aspect: "wide" })],
  ];
  for (const [what, res] of cases) assert.equal(res.status, 400, what);
  assert.equal(planFiles(), count);
  assert.equal((await prisma.eventSeatLayout.findUniqueOrThrow({ where: { eventId } })).planUrl, null);
});

test("only the event's own organizer can read or change the hall", async () => {
  const count = planFiles();
  const [seat] = await seatsOf(eventId);
  for (const token of [other.token, visitorToken, ""]) {
    const answers = [
      await call("GET", `${tickets}/seat-map?eventId=${eventId}`, undefined, token),
      await call("PUT", `${tickets}/seat-layout`, { eventId, stageElevation: 3 }, token),
      await call("DELETE", `${tickets}/seat-plan?eventId=${eventId}`, undefined, token),
      await call("POST", `${tickets}/${typeId}/seats/limited-view`, { seatIds: [seat.id], limitedView: true }, token),
      await call("POST", `${tickets}/${typeId}/seats/shift`, { section: "Stalls", rotate: 10 }, token),
      await uploadPlan({ token }),
    ];
    for (const res of answers) assert.ok([401, 403, 404].includes(res.status), `${res.url} answered ${res.status}`);
  }
  assert.equal(planFiles(), count, "nothing was stored for a stranger");
  assert.deepEqual((await seatsOf(eventId))[0], seat);
});

test("a limited view is told to buyers and changes nothing else", async () => {
  const [first, second] = await seatsOf(eventId);
  const res = await call("POST", `${tickets}/${typeId}/seats/limited-view`, { seatIds: [first.id, second.id, first.id], limitedView: true });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(((await res.json()) as { updated: number }).updated, 2);
  const pub = (await (await fetch(`${baseUrl}/api/public/events/${eventId}/seats`)).json()) as { seats: Array<{ id: string; limitedView: boolean; state: string }> };
  assert.deepEqual(pub.seats.filter((seat) => seat.limitedView).map((seat) => seat.id).sort(), [first.id, second.id].sort());
  assert.ok(pub.seats.every((seat) => seat.state === "available"));
  await call("POST", `${tickets}/${typeId}/seats/limited-view`, { seatIds: [second.id], limitedView: false });
  assert.deepEqual((await seatsOf(eventId)).filter((seat) => seat.limitedView).map((seat) => seat.id), [first.id]);
  assert.equal((await call("POST", `${tickets}/${typeId}/seats/limited-view`, { seatIds: [crypto.randomUUID()], limitedView: true })).status, 404);
});

test("a section turns and resizes around its middle", async () => {
  const before = await seatsOf(eventId);
  const mid = (seats: typeof before, axis: "x" | "y") => (Math.min(...seats.map((s) => s[axis]!)) + Math.max(...seats.map((s) => s[axis]!))) / 2;
  const [cx, cy] = [mid(before, "x"), mid(before, "y")];
  const res = await call("POST", `${tickets}/${typeId}/seats/shift`, { section: "Stalls", rotate: 90, scale: 1.5 });
  assert.equal(res.status, 200, await res.clone().text());
  const turned = await seatsOf(eventId);
  turned.forEach((seat, i) => {
    // A quarter turn clockwise on a map whose y grows downwards: right becomes down.
    assert.ok(Math.abs(seat.x! - (cx - (before[i].y! - cy) * 1.5)) < 0.01);
    assert.ok(Math.abs(seat.y! - (cy + (before[i].x! - cx) * 1.5)) < 0.01);
    assert.deepEqual([seat.id, seat.row, seat.number, seat.position], [before[i].id, before[i].row, before[i].number, before[i].position]);
  });
  assert.equal((await call("POST", `${tickets}/${typeId}/seats/shift`, { section: "Stalls", scale: 0 })).status, 400);
});

test("copying or repeating a seated event brings its hall, with every seat free", async () => {
  const uploaded = ((await (await uploadPlan()).json()) as { layout: Layout }).layout;
  const source = await seatsOf(eventId);
  const free = source.filter((seat) => !seat.accessible && !seat.companionOfSeatId);
  await call("POST", `${tickets}/${typeId}/seats/block`, { seatIds: [free[0].id], blocked: true });
  const bought = await fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
    method: "POST", headers: { ...headers(visitorToken), "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ attendeeName: "Seat Buyer", attendeeEmail: visitorEmail, lines: [{ eventTicketTypeId: typeId, quantity: 1, seatIds: [free[1].id] }] }),
  });
  assert.ok([200, 201].includes(bought.status), await bought.clone().text());

  const copied = await call("POST", `/api/events/${eventId}/duplicate`);
  assert.equal(copied.status, 201, await copied.clone().text());
  const copyId = ((await copied.json()) as { event: { id: string } }).event.id;
  const day = new Date(Date.now() + 86400000 * 27).toISOString().slice(0, 10);
  const repeated = await call("POST", "/api/organizer/event-series/repeat", { eventId, occurrences: [{ startDate: day }] });
  const copies = [copyId];
  if (repeated.status === 201) copies.push(((await repeated.json()) as { events: Array<{ id: string }> }).events[0].id);
  else assert.fail(`${repeated.status} ${await repeated.text()}`);

  const now = await seatsOf(eventId);
  for (const id of copies) {
    const seats = await seatsOf(id);
    const type = await prisma.eventTicketType.findFirstOrThrow({ where: { eventId: id } });
    const shape = (list: typeof seats) => list.map((s) => [s.section, s.row, s.number, s.position, s.x, s.y, s.accessible, s.blocked, s.limitedView]);
    assert.deepEqual(shape(seats), shape(now));
    assert.ok(seats.every((s) => s.eventTicketTypeId === type.id && s.ticketId === null && s.heldByReservationId === null));
    assert.ok(seats.every((s) => !now.some((old) => old.id === s.id)), "the copy has seats of its own");
    const byId = new Map(seats.map((s) => [s.id, s]));
    const pairs = seats.filter((s) => s.companionOfSeatId);
    assert.equal(pairs.length, 2);
    assert.ok(pairs.every((s) => byId.get(s.companionOfSeatId!)?.accessible), "companion seats point at the copy's own wheelchair seats");
    const layout = await prisma.eventSeatLayout.findUniqueOrThrow({ where: { eventId: id } });
    assert.equal(layout.seatViewEnabled, true);
    assert.equal(layout.planUrl, uploaded.plan!.url);
  }
  // The copies show the same picture, so it stays until the last hall lets go of it.
  await call("DELETE", `${tickets}/seat-plan?eventId=${eventId}`);
  assert.ok(fs.existsSync(planFile(uploaded.plan!.url)));
  for (const id of copies) assert.equal((await call("DELETE", `${tickets}/seat-plan?eventId=${id}`)).status, 200);
  assert.ok(!fs.existsSync(planFile(uploaded.plan!.url)));
});

test("seats from before the hall map keep the view off", async () => {
  await saveLayout({ seatViewEnabled: false });
  const [seat] = await seatsOf(eventId);
  await prisma.eventSeat.update({ where: { id: seat.id }, data: { x: null, y: null } });
  const res = await call("PUT", `${tickets}/seat-layout`, { eventId, seatViewEnabled: true });
  assert.equal(res.status, 409);
  await prisma.eventSeat.update({ where: { id: seat.id }, data: { x: seat.x, y: seat.y } });
});

test("a cancelled event's hall can be read but not changed", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { status: "CANCELLED" } });
  const [seat] = await seatsOf(eventId);
  assert.equal((await call("GET", `${tickets}/seat-map?eventId=${eventId}`)).status, 200);
  assert.equal((await call("PUT", `${tickets}/seat-layout`, { eventId, stageElevation: 2 })).status, 409);
  assert.equal((await uploadPlan()).status, 409);
  assert.equal((await call("DELETE", `${tickets}/seat-plan?eventId=${eventId}`)).status, 409);
  assert.equal((await call("POST", `${tickets}/${typeId}/seats/limited-view`, { seatIds: [seat.id], limitedView: true })).status, 409);
});
