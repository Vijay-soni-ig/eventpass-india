import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall } from "./helpers/phase21bFixtures";
import { MAX_HOLD_DAYS, canReserveDespiteHold, holdEndProblem, holdIsActive } from "../src/lib/stallHolds";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

function api(path: string, token: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

const DAY = 24 * 60 * 60 * 1000;

test("hold rules", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  assert.equal(holdIsActive({ heldForId: null, heldUntil: null }, now), false);
  assert.equal(holdIsActive({ heldForId: "p1", heldUntil: null }, now), true, "no end date = until released");
  assert.equal(holdIsActive({ heldForId: "p1", heldUntil: new Date(now.getTime() + DAY) }, now), true);
  assert.equal(holdIsActive({ heldForId: "p1", heldUntil: new Date(now.getTime() - 1) }, now), false);
  assert.equal(holdIsActive({ heldForId: "p1", heldUntil: now }, now), false, "ends at the instant");
  assert.equal(canReserveDespiteHold({ heldForId: "p1", heldUntil: null }, "p1", now), true);
  assert.equal(canReserveDespiteHold({ heldForId: "p1", heldUntil: null }, "p2", now), false);
  assert.equal(canReserveDespiteHold({ heldForId: null, heldUntil: null }, "p2", now), true);
  assert.equal(holdEndProblem(new Date(now.getTime() + DAY), now), null);
  assert.match(holdEndProblem(new Date(now.getTime() - DAY), now) ?? "", /future/);
  assert.match(holdEndProblem(new Date(now.getTime() + (MAX_HOLD_DAYS + 1) * DAY), now) ?? "", /at most/);
  assert.match(holdEndProblem(new Date("nope"), now) ?? "", /valid/);
});

async function publishedHall(token: string, exhibitionId: string, stallIds: string[]) {
  const base = `/api/exhibitions/${exhibitionId}/floor-plan-layouts`;
  const created = await api(base, token, { method: "POST", body: JSON.stringify({ name: "Hold Hall", canvasWidth: 1000, canvasHeight: 700 }) });
  const plan = ((await created.json()) as { floorPlan: { id: string; version: number } }).floorPlan;
  let version = plan.version;
  for (const [i, stallId] of stallIds.entries()) {
    const added = await api(`${base}/${plan.id}/objects`, token, { method: "POST", body: JSON.stringify({ expectedVersion: version, stallId, x: 10 + i * 150, y: 10, width: 100, height: 100 }) });
    assert.equal(added.status, 201);
    version += 1;
  }
  const published = await api(`${base}/${plan.id}/publish`, token, { method: "POST", body: JSON.stringify({ expectedVersion: version }) });
  assert.equal(published.status, 200);
}

async function planAs(token: string, participationId: string) {
  const res = await fetch(`${baseUrl}/api/exhibitor/participations/${participationId}/floor-plan`, { headers: { Authorization: `Bearer ${token}` } });
  const body = (await res.json()) as { floorPlan: { objects: Array<{ stallId: string; stall: { status: string; heldForYou?: boolean } }> } };
  return new Map(body.floorPlan.objects.map((o) => [o.stallId, o.stall]));
}

test("holds: kept for one exhibitor, hidden from others and the public, cleared on their reservation", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-hold", ts);
  organizerIds.push(organizerId);
  const ids: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const stall = await createStall(baseUrl, token, firstExhibitionId, 7000 + i);
    assert.equal(stall.status, 201);
    ids.push(stall.body.stall.id);
  }
  await publishedHall(token, firstExhibitionId, ids);

  const a = await applyAsExhibitor(baseUrl, firstExhibitionId, "hold-a", ts);
  const b = await applyAsExhibitor(baseUrl, firstExhibitionId, "hold-b", ts + 1);
  await approveParticipation(baseUrl, token, firstExhibitionId, a.participationId);
  const pending = b.participationId; // applied, not approved yet
  const holdUrl = (stallId: string) => `/api/exhibitions/${firstExhibitionId}/stalls/${stallId}/hold`;
  const hold = (stallId: string, body: unknown) => api(holdUrl(stallId), token, { method: "PUT", body: JSON.stringify(body) });

  // Only an approved exhibitor can be given a hold.
  const notApproved = await hold(ids[0], { participationId: pending });
  assert.equal(notApproved.status, 409);

  await approveParticipation(baseUrl, token, firstExhibitionId, b.participationId);

  // Validation.
  assert.equal((await hold(ids[0], { participationId: a.participationId, heldUntil: "2020-01-01" })).status, 400, "past end date");
  assert.equal((await hold(ids[0], { participationId: "nope" })).status, 404, "unknown exhibitor");
  assert.equal((await hold(ids[0], {})).status, 400, "missing exhibitor");

  // Hold stall 0 for A, with a note and an end date.
  const future = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10);
  const set = await hold(ids[0], { participationId: a.participationId, heldUntil: future, note: "Promised at the roadshow" });
  assert.equal(set.status, 200, JSON.stringify(await set.clone().json()));

  // The organizer's list says who it is held for.
  const list = (await (await api("/api/exhibitions", token)).json()) as { exhibitions: Array<{ id: string; stalls: Array<{ id: string; holdActive?: boolean; heldForName?: string | null }> }> };
  const row = list.exhibitions.find((e) => e.id === firstExhibitionId)!.stalls.find((s) => s.id === ids[0])!;
  assert.equal(row.holdActive, true);
  assert.ok(row.heldForName);

  // B sees it as reserved; A sees it as theirs; the public sees reserved.
  const seenByB = await planAs(b.token, b.participationId);
  assert.equal(seenByB.get(ids[0])?.status, "reserved");
  assert.equal(seenByB.get(ids[0])?.heldForYou, undefined);
  assert.equal(seenByB.get(ids[1])?.status, "available");
  const seenByA = await planAs(a.token, a.participationId);
  assert.equal(seenByA.get(ids[0])?.status, "available");
  assert.equal(seenByA.get(ids[0])?.heldForYou, true);
  const pub = (await (await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/floor-plan`)).json()) as { floorPlan: { objects: Array<{ stallId: string; stall: { status: string; heldForYou?: boolean } }> } };
  const publicStall = pub.floorPlan.objects.find((o) => o.stallId === ids[0])!.stall;
  assert.equal(publicStall.status, "reserved");
  assert.equal(publicStall.heldForYou, undefined);

  // B cannot reserve it; A can, and the hold is cleared.
  const blocked = await selectStall(baseUrl, b.token, b.participationId, ids[0]);
  assert.equal(blocked.status, 409);
  assert.match(JSON.stringify(blocked.body), /held/i);
  const taken = await selectStall(baseUrl, a.token, a.participationId, ids[0]);
  assert.equal(taken.status, 200, JSON.stringify(taken.body));
  const afterReserve = await prisma.stall.findUniqueOrThrow({ where: { id: ids[0] } });
  assert.equal(afterReserve.status, "reserved");
  assert.equal(afterReserve.heldForId, null);
  assert.equal(afterReserve.heldUntil, null);

  // A reserved stall cannot be held.
  assert.equal((await hold(ids[0], { participationId: b.participationId })).status, 409);

  // Release is idempotent and frees the stall for everyone.
  assert.equal((await hold(ids[1], { participationId: b.participationId })).status, 200);
  assert.equal((await api(holdUrl(ids[1]), token, { method: "DELETE" })).status, 204);
  assert.equal((await api(holdUrl(ids[1]), token, { method: "DELETE" })).status, 204);
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: ids[1] } })).heldForId, null);

  // An expired hold no longer blocks anyone (A's participation already reserved a stall, so the record is set directly).
  await prisma.stall.update({ where: { id: ids[2] }, data: { heldForId: a.participationId, heldUntil: new Date(Date.now() - 1000) } });
  assert.equal((await planAs(b.token, b.participationId)).get(ids[2])?.status, "available");
  const takenByB = await selectStall(baseUrl, b.token, b.participationId, ids[2]);
  assert.equal(takenByB.status, 200, JSON.stringify(takenByB.body));
});

test("holds: another organizer gets 404 and cannot hold or release", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "stall-hold-owner", ts + 10);
  const outsider = await bootstrapOrganizer(baseUrl, "stall-hold-outsider", ts + 11);
  organizerIds.push(owner.organizerId, outsider.organizerId);
  const stall = await createStall(baseUrl, owner.token, owner.firstExhibitionId, 5000);
  const id = stall.body.stall.id as string;
  const url = `/api/exhibitions/${owner.firstExhibitionId}/stalls/${id}/hold`;
  assert.equal((await api(url, outsider.token, { method: "PUT", body: JSON.stringify({ participationId: "x" }) })).status, 404);
  assert.equal((await api(url, outsider.token, { method: "DELETE" })).status, 404);
});

test("live stalls: organizer sees who has each stall and active holds; others get 404", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "stall-live-owner", ts + 20);
  const outsider = await bootstrapOrganizer(baseUrl, "stall-live-outsider", ts + 21);
  organizerIds.push(owner.organizerId, outsider.organizerId);
  const ids: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const stall = await createStall(baseUrl, owner.token, owner.firstExhibitionId, 3000 + i);
    ids.push(stall.body.stall.id);
  }
  const a = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "live-a", ts + 20);
  const b = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "live-b", ts + 21);
  await approveParticipation(baseUrl, owner.token, owner.firstExhibitionId, a.participationId);
  await approveParticipation(baseUrl, owner.token, owner.firstExhibitionId, b.participationId);
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, ids[0])).status, 200);
  assert.equal((await api(`/api/exhibitions/${owner.firstExhibitionId}/stalls/${ids[1]}/hold`, owner.token, { method: "PUT", body: JSON.stringify({ participationId: b.participationId }) })).status, 200);

  const res = await api(`/api/exhibitions/${owner.firstExhibitionId}/live-stalls`, owner.token);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { asOf: string; stalls: Array<{ id: string; status: string; price: number; exhibitorName: string | null; holdActive: boolean; heldForName: string | null; updatedAt: string; takenAt: string | null }> };
  assert.ok(Date.parse(body.asOf) > 0);
  assert.equal(body.stalls.length, 3);
  const byId = new Map(body.stalls.map((s) => [s.id, s]));
  assert.equal(byId.get(ids[0])?.status, "reserved");
  assert.ok(byId.get(ids[0])?.exhibitorName, "the exhibitor holding the stall is named");
  assert.equal(byId.get(ids[0])?.holdActive, false);
  assert.equal(byId.get(ids[1])?.status, "available");
  assert.equal(byId.get(ids[1])?.holdActive, true);
  assert.ok(byId.get(ids[1])?.heldForName);
  assert.equal(byId.get(ids[2])?.holdActive, false);
  assert.equal(typeof byId.get(ids[2])?.price, "number");
  // The sell-out replay: a reserved stall is timed from its reservation; a held or free one is not taken.
  assert.ok(Date.parse(byId.get(ids[0])?.takenAt ?? "") > 0, "a reserved stall has a taken time");
  assert.equal(byId.get(ids[1])?.takenAt, null);
  assert.equal(byId.get(ids[2])?.takenAt, null);

  assert.equal((await api(`/api/exhibitions/${owner.firstExhibitionId}/live-stalls`, outsider.token)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/exhibitions/${owner.firstExhibitionId}/live-stalls`)).status, 401);
});

test("live leads: scans per stall in the last 15 and 60 minutes, organizer only", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "stall-pulse-owner", ts + 30);
  const outsider = await bootstrapOrganizer(baseUrl, "stall-pulse-outsider", ts + 31);
  organizerIds.push(owner.organizerId, outsider.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId, "a new exhibition has its event");
  const eventId = exhibition.eventId!;
  const stallA = (await createStall(baseUrl, owner.token, owner.firstExhibitionId, 4000)).body.stall.id as string;
  const stallB = (await createStall(baseUrl, owner.token, owner.firstExhibitionId, 4001)).body.stall.id as string;
  const a = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "pulse-a", ts + 30);
  await approveParticipation(baseUrl, owner.token, owner.firstExhibitionId, a.participationId);
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, stallB)).status, 200);
  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: a.participationId }, select: { exhibitorBusinessId: true } });
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
  const lead = (extra: Record<string, unknown>, at: Date, n: number) =>
    prisma.eventLead.create({ data: { eventId, exhibitorBusinessId: participation.exhibitorBusinessId, visitorName: `Pulse ${n}`, visitorEmail: `pulse-${ts}-${n}@example.com`, capturedAt: at, ...extra } });
  await lead({ stallId: stallA }, minutesAgo(5), 1);
  await lead({ stallId: stallA }, minutesAgo(40), 2);
  await lead({ stallId: stallA }, minutesAgo(90), 3); // older than an hour: not counted
  await lead({ exhibitionExhibitorId: a.participationId }, minutesAgo(2), 4); // no stall: counts for the exhibitor's stall

  const res = await api(`/api/exhibitions/${owner.firstExhibitionId}/live-leads`, owner.token);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { asOf: string; stalls: Array<{ stallId: string; last15: number; last60: number }> };
  assert.ok(Date.parse(body.asOf) > 0);
  const byId = new Map(body.stalls.map((s) => [s.stallId, s]));
  assert.deepEqual(byId.get(stallA), { stallId: stallA, last15: 1, last60: 2 });
  assert.deepEqual(byId.get(stallB), { stallId: stallB, last15: 1, last60: 1 });

  assert.equal((await api(`/api/exhibitions/${owner.firstExhibitionId}/live-leads`, outsider.token)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/exhibitions/${owner.firstExhibitionId}/live-leads`)).status, 401);
  await prisma.eventLead.deleteMany({ where: { eventId } });
});
