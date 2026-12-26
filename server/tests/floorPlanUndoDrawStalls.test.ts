import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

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

async function jsonRequest(path: string, token: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

async function setup(label: string, offset: number) {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, label, ts + offset);
  organizerIds.push(organizerId);
  const base = `/api/exhibitions/${firstExhibitionId}/floor-plan-layouts`;
  const create = await jsonRequest(base, token, { method: "POST", body: JSON.stringify({ name: "Hall", canvasWidth: 1000, canvasHeight: 700 }) });
  assert.equal(create.status, 201);
  const plan = (await create.json()).floorPlan as { id: string; version: number };
  return { token, exhibitionId: firstExhibitionId, base, planId: plan.id, version: plan.version };
}

const stall = (code: string, i = 0) => ({ code, stallType: "standard", price: 5000, x: 10 + i * 80, y: 10, width: 60, height: 40 });

async function draw(ctx: { base: string; token: string }, planId: string, version: number, codes: string[]) {
  const res = await jsonRequest(`${ctx.base}/${planId}/draw-stalls`, ctx.token, { method: "POST", body: JSON.stringify({ expectedVersion: version, stalls: codes.map((c, i) => stall(c, i)) }) });
  assert.equal(res.status, 201);
  return (await res.json()) as { created: number; version: number; stallIds: string[] };
}

const undo = (ctx: { base: string; token: string }, planId: string, version: number, stallIds: string[]) =>
  jsonRequest(`${ctx.base}/${planId}/undo-draw-stalls`, ctx.token, { method: "POST", body: JSON.stringify({ expectedVersion: version, stallIds }) });

test("undo-draw-stalls removes exactly the import's stalls and their map objects, with one version bump", async () => {
  const ctx = await setup("undo-ok", 1);
  const first = await draw(ctx, ctx.planId, ctx.version, ["K1", "K2"]);
  const second = await draw(ctx, ctx.planId, first.version, ["N1", "N2", "N3"]);

  const res = await undo(ctx, ctx.planId, second.version, second.stallIds);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.removed, 3);
  assert.equal(body.version, second.version + 1);

  assert.equal(await prisma.stall.count({ where: { id: { in: second.stallIds } } }), 0);
  assert.equal(await prisma.stall.count({ where: { id: { in: first.stallIds } } }), 2, "the earlier stalls stay");
  const detail = await (await jsonRequest(`${ctx.base}/${ctx.planId}`, ctx.token)).json();
  assert.equal(detail.objects.length, 2);
  assert.equal(detail.floorPlan.version, second.version + 1);
});

test("draw-stalls saves the scale a file stated only on a plan without scale or stalls, and undo takes it back", async () => {
  const ctx = await setup("undo-scale", 6);
  const scaleOf = async () => {
    const row = await prisma.floorPlan.findUniqueOrThrow({ where: { id: ctx.planId }, select: { scaleMetresPerUnit: true } });
    return row.scaleMetresPerUnit === null ? null : Number(row.scaleMetresPerUnit);
  };
  const drawScaled = async (version: number, code: string, scaleMetresPerUnit: number) => {
    const res = await jsonRequest(`${ctx.base}/${ctx.planId}/draw-stalls`, ctx.token, { method: "POST", body: JSON.stringify({ expectedVersion: version, stalls: [stall(code)], scaleMetresPerUnit }) });
    assert.equal(res.status, 201, await res.clone().text());
    return (await res.json()) as { version: number; stallIds: string[]; scaleSet: boolean };
  };

  const first = await drawScaled(ctx.version, "C1", 0.0125);
  assert.equal(first.scaleSet, true);
  assert.equal(await scaleOf(), 0.0125);

  const res = await jsonRequest(`${ctx.base}/${ctx.planId}/undo-draw-stalls`, ctx.token, { method: "POST", body: JSON.stringify({ expectedVersion: first.version, stallIds: first.stallIds, clearScale: true }) });
  assert.equal(res.status, 200);
  assert.equal(await scaleOf(), null);

  // With stalls already on the plan, drawn at who knows what scale, the file's scale is ignored.
  const plain = await draw(ctx, ctx.planId, first.version + 1, ["C2"]);
  const second = await drawScaled(plain.version, "C3", 0.5);
  assert.equal(second.scaleSet, false);
  assert.equal(await scaleOf(), null);

  // A scale the organizer set is never replaced.
  await prisma.floorPlanObject.deleteMany({ where: { floorPlanId: ctx.planId } });
  await prisma.floorPlan.update({ where: { id: ctx.planId }, data: { scaleMetresPerUnit: 0.02 } });
  assert.equal((await drawScaled(second.version, "C4", 0.5)).scaleSet, false);
  assert.equal(await scaleOf(), 0.02);
});

test("undo-draw-stalls refuses when the plan has changed since the import, and removes nothing", async () => {
  const ctx = await setup("undo-stale", 2);
  const imported = await draw(ctx, ctx.planId, ctx.version, ["S1", "S2"]);
  // Something else is done to the plan afterwards.
  await draw(ctx, ctx.planId, imported.version, ["S3"]);

  const res = await undo(ctx, ctx.planId, imported.version, imported.stallIds);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "FLOOR_PLAN_VERSION_CONFLICT");
  assert.equal(await prisma.stall.count({ where: { id: { in: imported.stallIds } } }), 2);
});

test("undo-draw-stalls removes none of them when one has been reserved or booked", async () => {
  const ctx = await setup("undo-blocked", 3);
  const imported = await draw(ctx, ctx.planId, ctx.version, ["B1", "B2", "B3"]);
  await prisma.stall.update({ where: { id: imported.stallIds[1] }, data: { status: "reserved" } });

  const res = await undo(ctx, ctx.planId, imported.version, imported.stallIds);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.code, "UNDO_STALLS_BLOCKED");
  assert.match(body.error, /B2/);
  assert.match(body.error, /Nothing was removed/);
  assert.equal(await prisma.stall.count({ where: { id: { in: imported.stallIds } } }), 3);
  const detail = await (await jsonRequest(`${ctx.base}/${ctx.planId}`, ctx.token)).json();
  assert.equal(detail.floorPlan.version, imported.version, "the plan version is unchanged");
});

test("undo-draw-stalls only removes stalls that are on this plan", async () => {
  const ctx = await setup("undo-scope", 4);
  // A hall has one draft, so the other plan lives in a second hall.
  const hallRes = await jsonRequest(ctx.base.replace(/floor-plan-layouts$/, "halls"), ctx.token, { method: "POST", body: JSON.stringify({ name: "Other hall" }) });
  assert.equal(hallRes.status, 201, await hallRes.clone().text());
  const hallId = ((await hallRes.json()) as { hall: { id: string } }).hall.id;
  const otherPlan = await jsonRequest(ctx.base, ctx.token, { method: "POST", body: JSON.stringify({ hallId, name: "Other", canvasWidth: 1000, canvasHeight: 700 }) });
  assert.equal(otherPlan.status, 201);
  const other = (await otherPlan.json()).floorPlan as { id: string; version: number };
  const here = await draw(ctx, ctx.planId, ctx.version, ["H1"]);
  const there = await draw(ctx, other.id, other.version, ["T1"]);

  const res = await undo(ctx, ctx.planId, here.version, [...here.stallIds, ...there.stallIds]);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "UNDO_STALLS_BLOCKED");
  assert.equal(await prisma.stall.count({ where: { id: { in: [...here.stallIds, ...there.stallIds] } } }), 2);

  // A stall that does not exist at all is also refused.
  const missing = await undo(ctx, ctx.planId, here.version, [...here.stallIds, "00000000-0000-4000-8000-000000000000"]);
  assert.equal(missing.status, 409);
  assert.equal(await prisma.stall.count({ where: { id: { in: here.stallIds } } }), 1);
});

test("undo-draw-stalls validates the request and needs a signed-in organizer", async () => {
  const ctx = await setup("undo-input", 5);
  const path = `${ctx.base}/${ctx.planId}/undo-draw-stalls`;
  assert.equal((await jsonRequest(path, ctx.token, { method: "POST", body: JSON.stringify({ expectedVersion: ctx.version, stallIds: [] }) })).status, 400);
  assert.equal((await jsonRequest(path, ctx.token, { method: "POST", body: JSON.stringify({ expectedVersion: ctx.version, stallIds: ["not-a-uuid"] }) })).status, 400);
  const anonymous = await fetch(`${baseUrl}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedVersion: ctx.version, stallIds: ["00000000-0000-4000-8000-000000000000"] }) });
  assert.equal(anonymous.status, 401);
});
