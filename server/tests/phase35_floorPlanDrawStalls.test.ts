import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";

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

test("draw-stalls creates stalls and their map objects atomically with one version bump", async () => {
  const ctx = await setup("phase35-draw-ok", 1);
  const res = await jsonRequest(`${ctx.base}/${ctx.planId}/draw-stalls`, ctx.token, {
    method: "POST",
    body: JSON.stringify({ expectedVersion: ctx.version, stalls: [stall("D1", 0), { ...stall("D2", 1), rotation: 30 }] }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.created, 2);
  assert.equal(body.version, ctx.version + 1);

  const detail = await (await jsonRequest(`${ctx.base}/${ctx.planId}`, ctx.token)).json();
  assert.equal(detail.objects.length, 2);
  assert.equal(detail.floorPlan.version, ctx.version + 1);
  const stalls = await prisma.stall.findMany({ where: { id: { in: body.stallIds } } });
  assert.deepEqual(stalls.map((s) => s.code).sort(), ["D1", "D2"]);
  assert.ok(stalls.every((s) => s.status === "available" && s.exhibitionId === ctx.exhibitionId));
});

test("draw-stalls is all-or-nothing and rejects duplicates, stale versions and out-of-bounds shapes", async () => {
  const ctx = await setup("phase35-draw-rules", 2);
  const path = `${ctx.base}/${ctx.planId}/draw-stalls`;
  const post = (body: unknown) => jsonRequest(path, ctx.token, { method: "POST", body: JSON.stringify(body) });

  const oob = await post({ expectedVersion: ctx.version, stalls: [stall("A1", 0), { ...stall("A2", 1), x: 990 }] });
  assert.equal(oob.status, 400);
  assert.equal(await prisma.stall.count({ where: { exhibitionId: ctx.exhibitionId, code: { in: ["A1", "A2"] } } }), 0);

  const repeated = await post({ expectedVersion: ctx.version, stalls: [stall("B1", 0), stall("b1", 1)] });
  assert.equal(repeated.status, 400);
  assert.equal((await repeated.json()).code, "STALL_CODE_DUPLICATE");

  const stale = await post({ expectedVersion: ctx.version + 5, stalls: [stall("C1")] });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "FLOOR_PLAN_VERSION_CONFLICT");

  assert.equal((await post({ expectedVersion: ctx.version, stalls: [] })).status, 400);

  assert.equal((await post({ expectedVersion: ctx.version, stalls: [stall("E1")] })).status, 201);
  const clash = await post({ expectedVersion: ctx.version + 1, stalls: [stall("e1", 1)] });
  assert.equal(clash.status, 409);
  assert.equal((await clash.json()).code, "STALL_CODE_DUPLICATE");
});

test("draw-stalls cannot be used on another organizer's plan or on a published plan", async () => {
  const ctx = await setup("phase35-draw-tenant", 3);
  const other = await setup("phase35-draw-other", 4);
  const cross = await jsonRequest(`${ctx.base}/${ctx.planId}/draw-stalls`, other.token, {
    method: "POST",
    body: JSON.stringify({ expectedVersion: ctx.version, stalls: [stall("X1")] }),
  });
  assert.equal(cross.status, 404);

  const seeded = await jsonRequest(`${ctx.base}/${ctx.planId}/draw-stalls`, ctx.token, {
    method: "POST",
    body: JSON.stringify({ expectedVersion: ctx.version, stalls: [stall("P1")] }),
  });
  assert.equal(seeded.status, 201);
  const publish = await jsonRequest(`${ctx.base}/${ctx.planId}/publish`, ctx.token, { method: "POST", body: JSON.stringify({ expectedVersion: ctx.version + 1 }) });
  assert.equal(publish.status, 200);
  const afterPublish = await jsonRequest(`${ctx.base}/${ctx.planId}/draw-stalls`, ctx.token, {
    method: "POST",
    body: JSON.stringify({ expectedVersion: ctx.version + 1, stalls: [stall("P2", 1)] }),
  });
  assert.equal(afterPublish.status, 409);
});

test("draw-stalls accepts a hall-sized import (250 stalls) atomically and rejects more than 1000", async () => {
  const ctx = await setup("phase35-draw-bulk", 5);
  // The default plan caps stalls (25); a hall-sized import needs a plan without that limit.
  await setSubscription(organizerIds[organizerIds.length - 1], "enterprise", "active");
  const many = Array.from({ length: 250 }, (_, i) => ({
    code: `H${i + 1}`,
    stallType: "standard",
    price: 1000,
    x: 10 + (i % 25) * 38,
    y: 10 + Math.floor(i / 25) * 38,
    width: 30,
    height: 30,
  }));
  const ok = await jsonRequest(`${ctx.base}/${ctx.planId}/draw-stalls`, ctx.token, {
    method: "POST",
    body: JSON.stringify({ expectedVersion: ctx.version, stalls: many }),
  });
  assert.equal(ok.status, 201, JSON.stringify(await ok.clone().json()));
  assert.equal((await ok.json()).created, 250);
  const detail = await (await jsonRequest(`${ctx.base}/${ctx.planId}`, ctx.token)).json();
  assert.equal(detail.objects.length, 250);
  assert.equal(detail.floorPlan.version, ctx.version + 1);

  const tooMany = await jsonRequest(`${ctx.base}/${ctx.planId}/draw-stalls`, ctx.token, {
    method: "POST",
    body: JSON.stringify({ expectedVersion: ctx.version + 1, stalls: Array.from({ length: 1001 }, (_, i) => ({ ...many[0], code: `Z${i}` })) }),
  });
  assert.equal(tooMany.status, 400);
});
