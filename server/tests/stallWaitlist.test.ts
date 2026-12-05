import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall } from "./helpers/phase21bFixtures";
import { MAX_WAITLIST_ENTRIES, WAITLIST_OFFER_HOURS } from "../src/lib/stallWaitlist";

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

const join = (token: string, participationId: string, stallId: string) =>
  api(`/api/exhibitor/participations/${participationId}/waitlist`, token, { method: "POST", body: JSON.stringify({ stallId }) });
const leave = (token: string, participationId: string, stallId: string) =>
  api(`/api/exhibitor/participations/${participationId}/waitlist/${stallId}`, token, { method: "DELETE" });
const mine = async (token: string, participationId: string) =>
  ((await (await api(`/api/exhibitor/participations/${participationId}/waitlist`, token)).json()) as { waitlist: Array<{ stallId: string; status: string; position: number }> }).waitlist;

async function publishedPlan(token: string, exhibitionId: string, stallIds: string[]) {
  const base = `/api/exhibitions/${exhibitionId}/floor-plan-layouts`;
  const created = await api(base, token, { method: "POST", body: JSON.stringify({ name: "Wait Hall", canvasWidth: 1000, canvasHeight: 700 }) });
  const plan = ((await created.json()) as { floorPlan: { id: string; version: number } }).floorPlan;
  let version = plan.version;
  for (const [i, stallId] of stallIds.entries()) {
    const added = await api(`${base}/${plan.id}/objects`, token, { method: "POST", body: JSON.stringify({ expectedVersion: version, stallId, x: 10 + i * 120, y: 10, width: 100, height: 100 }) });
    assert.equal(added.status, 201);
    version += 1;
  }
  assert.equal((await api(`${base}/${plan.id}/publish`, token, { method: "POST", body: JSON.stringify({ expectedVersion: version }) })).status, 200);
}

async function viewStall(token: string, participationId: string, stallId: string) {
  const res = await api(`/api/exhibitor/participations/${participationId}/floor-plan`, token);
  const body = (await res.json()) as { floorPlan: { objects: Array<{ stallId: string; stall: { status: string; heldForYou?: boolean } }> } };
  return body.floorPlan.objects.find((o) => o.stallId === stallId)!.stall;
}

test("waitlist: join rules, queue order, offer on release, decline passes it on, taking it fulfils", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-waitlist", ts);
  organizerIds.push(organizerId);
  const stalls: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const stall = await createStall(baseUrl, token, firstExhibitionId, 9000 + i);
    assert.equal(stall.status, 201);
    stalls.push(stall.body.stall.id);
  }
  const [S, FREE] = stalls;
  await publishedPlan(token, firstExhibitionId, stalls);

  const a = await applyAsExhibitor(baseUrl, firstExhibitionId, "wl-a", ts);
  const b = await applyAsExhibitor(baseUrl, firstExhibitionId, "wl-b", ts + 1);
  const c = await applyAsExhibitor(baseUrl, firstExhibitionId, "wl-c", ts + 2);
  const d = await applyAsExhibitor(baseUrl, firstExhibitionId, "wl-d", ts + 3);
  for (const x of [a, b, c]) await approveParticipation(baseUrl, token, firstExhibitionId, x.participationId);

  assert.equal((await selectStall(baseUrl, a.token, a.participationId, S)).status, 200);

  // Rules: not approved, free stall, own stall, unknown stall.
  assert.equal((await join(d.token, d.participationId, S)).status, 400, "applicants cannot wait");
  assert.equal((await join(b.token, b.participationId, FREE)).status, 409, "a free stall should just be reserved");
  assert.equal((await join(a.token, a.participationId, S)).status, 409, "your own stall");
  assert.equal((await join(b.token, b.participationId, "nope")).status, 404);

  // Queue order, idempotent re-join.
  const joinB = await join(b.token, b.participationId, S);
  assert.equal(joinB.status, 201);
  assert.equal(((await joinB.json()) as { position: number }).position, 1);
  const joinC = await join(c.token, c.participationId, S);
  assert.equal(((await joinC.json()) as { position: number }).position, 2);
  assert.equal(((await (await join(c.token, c.participationId, S)).json()) as { position: number }).position, 2);
  assert.deepEqual((await mine(b.token, b.participationId)).map((e) => [e.stallId, e.status, e.position]), [[S, "waiting", 1]]);

  // A's reservation lapses; the next view of the plan offers the stall to B.
  await prisma.stall.update({ where: { id: S }, data: { reservedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
  const seenByB = await viewStall(b.token, b.participationId, S);
  assert.equal(seenByB.status, "available");
  assert.equal(seenByB.heldForYou, true);
  const held = await prisma.stall.findUniqueOrThrow({ where: { id: S } });
  assert.equal(held.heldForId, b.participationId);
  const hours = ((held.heldUntil?.getTime() ?? 0) - Date.now()) / 3_600_000;
  assert.ok(hours > WAITLIST_OFFER_HOURS - 0.1 && hours <= WAITLIST_OFFER_HOURS, `offer lasts about ${WAITLIST_OFFER_HOURS}h, got ${hours}`);
  assert.equal(held.holdNote, "Waitlist offer");
  assert.equal((await mine(b.token, b.participationId))[0].status, "offered");
  assert.equal((await viewStall(c.token, c.participationId, S)).status, "reserved", "C sees it as taken while B holds the offer");
  assert.equal((await selectStall(baseUrl, c.token, c.participationId, S)).status, 409);
  const queued = await prisma.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`SELECT count(*)::bigint AS n FROM notification_intents WHERE event_type = 'STALL_WAITLIST_OFFER' AND entity_id = ${b.participationId}`);
  assert.equal(Number(queued[0].n), 1, "B was notified once");

  // B declines; C gets it.
  assert.equal((await leave(b.token, b.participationId, S)).status, 204);
  assert.deepEqual(await mine(b.token, b.participationId), []);
  const afterDecline = await viewStall(c.token, c.participationId, S);
  assert.equal(afterDecline.status, "available");
  assert.equal(afterDecline.heldForYou, true);
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: S } })).heldForId, c.participationId);

  // C takes it: entry fulfilled and the hold is gone.
  assert.equal((await selectStall(baseUrl, c.token, c.participationId, S)).status, 200);
  const after = await prisma.stall.findUniqueOrThrow({ where: { id: S } });
  assert.equal(after.status, "reserved");
  assert.equal(after.heldForId, null);
  assert.equal((await prisma.stallWaitlistEntry.findUniqueOrThrow({ where: { stallId_participationId: { stallId: S, participationId: c.participationId } } })).status, "fulfilled");
});

test("waitlist: a lapsed offer passes to the next exhibitor; the queue is capped", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-waitlist-lapse", ts + 20);
  organizerIds.push(organizerId);
  const stalls: string[] = [];
  for (let i = 0; i < MAX_WAITLIST_ENTRIES + 2; i += 1) {
    const stall = await createStall(baseUrl, token, firstExhibitionId, 4000 + i);
    stalls.push(stall.body.stall.id);
  }
  await publishedPlan(token, firstExhibitionId, stalls);
  const a = await applyAsExhibitor(baseUrl, firstExhibitionId, "wl2-a", ts + 20);
  const b = await applyAsExhibitor(baseUrl, firstExhibitionId, "wl2-b", ts + 21);
  const c = await applyAsExhibitor(baseUrl, firstExhibitionId, "wl2-c", ts + 22);
  for (const x of [a, b, c]) await approveParticipation(baseUrl, token, firstExhibitionId, x.participationId);

  // Cap: B can wait for MAX stalls that others hold, not one more.
  await prisma.stall.updateMany({ where: { id: { in: stalls } }, data: { status: "reserved", exhibitionExhibitorId: a.participationId, reservedAt: new Date() } });
  for (const stallId of stalls.slice(0, MAX_WAITLIST_ENTRIES)) assert.equal((await join(b.token, b.participationId, stallId)).status, 201);
  assert.equal((await join(b.token, b.participationId, stalls[MAX_WAITLIST_ENTRIES])).status, 409, "limit reached");

  // Lapse: free stall 0 (B first, then C in line); B ignores the offer until it runs out.
  const S = stalls[0];
  await join(c.token, c.participationId, S);
  await prisma.stall.update({ where: { id: S }, data: { status: "available", exhibitionExhibitorId: null, reservedAt: null } });
  assert.equal((await viewStall(b.token, b.participationId, S)).heldForYou, true);
  await prisma.stall.update({ where: { id: S }, data: { heldUntil: new Date(Date.now() - 1000) } });
  const seenByC = await viewStall(c.token, c.participationId, S);
  assert.equal(seenByC.heldForYou, true, "the offer moved to C");
  const entries = await prisma.stallWaitlistEntry.findMany({ where: { stallId: S }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(entries.map((e) => e.status), ["expired", "offered"]);
});

test("waitlist: another business cannot use a participation it does not own", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "stall-waitlist-owner", ts + 30);
  organizerIds.push(owner.organizerId);
  const stall = await createStall(baseUrl, owner.token, owner.firstExhibitionId, 1000);
  const mineEx = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "wl3-a", ts + 30);
  const other = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "wl3-b", ts + 31);
  assert.equal((await join(other.token, mineEx.participationId, stall.body.stall.id)).status, 404);
  assert.equal((await api(`/api/exhibitor/participations/${mineEx.participationId}/waitlist`, other.token)).status, 404);
});
