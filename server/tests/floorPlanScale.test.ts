import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { metresPerUnitFromLength, priceFromArea, sizeLabelFromScale, stallAreaSqm } from "../src/lib/planScale";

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

test("plan scale helpers", () => {
  assert.equal(metresPerUnitFromLength(50, 1000), 0.05);
  assert.equal(metresPerUnitFromLength(0, 1000), null);
  assert.equal(metresPerUnitFromLength(5, 0), null);
  assert.equal(metresPerUnitFromLength(5000000, 1), null, "absurd scales are rejected");
  assert.equal(stallAreaSqm(100, 60, 0.05), 15);
  assert.equal(sizeLabelFromScale(100, 60, 0.05), "3 x 5 m");
  assert.equal(sizeLabelFromScale(70, 50, 0.05), "2.5 x 3.5 m");
  assert.equal(priceFromArea(15, 1000, 100), 15000);
  assert.equal(priceFromArea(7.3, 1234, 500), 9000);
  assert.equal(priceFromArea(0, 1000), 0);
});

test("floor plan scale: set, validate, apply by area, skip booked, publish", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "fp-scale", ts);
  organizerIds.push(organizerId);
  const base = `/api/exhibitions/${firstExhibitionId}/floor-plan-layouts`;

  const created = await api(base, token, { method: "POST", body: JSON.stringify({ name: "Scale Hall", canvasWidth: 1000, canvasHeight: 700 }) });
  assert.equal(created.status, 201);
  const plan = ((await created.json()) as { floorPlan: { id: string; version: number } }).floorPlan;
  let version = plan.version;
  const detail = async () => ((await (await api(`${base}/${plan.id}`, token)).json()) as { floorPlan: Record<string, unknown> }).floorPlan;
  assert.equal((await detail()).scaleMetresPerUnit, null);

  // Three stalls: 100x60, 200x100 and one that will be sold.
  const ids: string[] = [];
  for (const [i, size] of [[0, [100, 60]], [1, [200, 100]], [2, [100, 100]]] as const) {
    const stall = await createStall(baseUrl, token, firstExhibitionId, 1000 + i);
    assert.equal(stall.status, 201);
    ids.push(stall.body.stall.id);
    const add = await api(`${base}/${plan.id}/objects`, token, {
      method: "POST",
      body: JSON.stringify({ expectedVersion: version, stallId: stall.body.stall.id, x: 10 + i * 300, y: 10, width: size[0], height: size[1] }),
    });
    assert.equal(add.status, 201);
    version += 1;
  }
  await prisma.stall.update({ where: { id: ids[2] }, data: { status: "sold" } });

  // Applying before a scale exists is refused with a clear code.
  const early = await api(`${base}/${plan.id}/apply-scale`, token, { method: "POST", body: JSON.stringify({ pricePerSqm: 1000 }) });
  assert.equal(early.status, 409);
  assert.equal(((await early.json()) as { code: string }).code, "FLOOR_PLAN_SCALE_MISSING");

  // Validation of the stored scale.
  for (const bad of [0, -1, 5000]) {
    const res = await api(`${base}/${plan.id}`, token, { method: "PATCH", body: JSON.stringify({ expectedVersion: version, scaleMetresPerUnit: bad }) });
    assert.equal(res.status, 400, `rejects scale ${bad}`);
  }
  const set = await api(`${base}/${plan.id}`, token, { method: "PATCH", body: JSON.stringify({ expectedVersion: version, scaleMetresPerUnit: 0.05 }) });
  assert.equal(set.status, 200);
  version += 1;
  assert.equal(Number((await detail()).scaleMetresPerUnit), 0.05);

  // Validation of the apply request.
  assert.equal((await api(`${base}/${plan.id}/apply-scale`, token, { method: "POST", body: JSON.stringify({}) })).status, 400);
  assert.equal((await api(`${base}/${plan.id}/apply-scale`, token, { method: "POST", body: JSON.stringify({ pricePerSqm: -5 }) })).status, 400);
  assert.equal((await api(`${base}/${plan.id}/apply-scale`, token, { method: "POST", body: JSON.stringify({ pricePerSqm: 5, roundTo: 7 }) })).status, 400);

  // 15 sq m and 50 sq m at 1000 per sq m; the sold stall is skipped.
  const apply = await api(`${base}/${plan.id}/apply-scale`, token, { method: "POST", body: JSON.stringify({ pricePerSqm: 1000, roundTo: 100, setSizeLabels: true }) });
  assert.equal(apply.status, 200);
  const result = (await apply.json()) as { updated: number; skipped: Array<{ id: string }> };
  assert.equal(result.updated, 2);
  assert.deepEqual(result.skipped.map((s) => s.id), [ids[2]]);
  const [a, b, sold] = await Promise.all(ids.map((id) => prisma.stall.findUniqueOrThrow({ where: { id } })));
  assert.equal(Number(a.price), 15000);
  assert.equal(a.size, "3 x 5 m");
  assert.equal(Number(b.price), 50000);
  assert.equal(b.size, "5 x 10 m");
  assert.equal(Number(sold.price), 1002, "a sold stall keeps its price");

  // Restricting to some stalls.
  const only = await api(`${base}/${plan.id}/apply-scale`, token, { method: "POST", body: JSON.stringify({ pricePerSqm: 2000, stallIds: [ids[0]] }) });
  assert.equal(((await only.json()) as { updated: number }).updated, 1);
  assert.equal(Number((await prisma.stall.findUniqueOrThrow({ where: { id: ids[0] } })).price), 30000);
  assert.equal(Number((await prisma.stall.findUniqueOrThrow({ where: { id: ids[1] } })).price), 50000);

  // The scale is published and survives "Edit plan".
  const publish = await api(`${base}/${plan.id}/publish`, token, { method: "POST", body: JSON.stringify({ expectedVersion: version }) });
  assert.equal(publish.status, 200);
  const pub = await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/floor-plan`);
  assert.equal(((await pub.json()) as { floorPlan: { scaleMetresPerUnit: number } }).floorPlan.scaleMetresPerUnit, 0.05);
  const clone = await api(`${base}/${plan.id}/clone`, token, { method: "POST" });
  assert.equal(clone.status, 201);
  const cloned = ((await clone.json()) as { floorPlan: { id: string } }).floorPlan;
  const clonedDetail = ((await (await api(`${base}/${cloned.id}`, token)).json()) as { floorPlan: { scaleMetresPerUnit: unknown } }).floorPlan;
  assert.equal(Number(clonedDetail.scaleMetresPerUnit), 0.05);
});

test("apply-scale: another organizer cannot reach the plan", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "fp-scale-owner", ts + 1);
  const outsider = await bootstrapOrganizer(baseUrl, "fp-scale-outsider", ts + 2);
  organizerIds.push(owner.organizerId, outsider.organizerId);
  const created = await api(`/api/exhibitions/${owner.firstExhibitionId}/floor-plan-layouts`, owner.token, { method: "POST", body: JSON.stringify({ name: "Private", canvasWidth: 500, canvasHeight: 500, scaleMetresPerUnit: 0.1 }) });
  const plan = ((await created.json()) as { floorPlan: { id: string } }).floorPlan;
  const res = await api(`/api/exhibitions/${owner.firstExhibitionId}/floor-plan-layouts/${plan.id}/apply-scale`, outsider.token, { method: "POST", body: JSON.stringify({ pricePerSqm: 1 }) });
  assert.equal(res.status, 404);
});
