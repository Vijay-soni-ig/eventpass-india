import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";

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

test("floor plan background settings: defaults, update, validation, clone and public read", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "fp-bg-settings", ts);
  organizerIds.push(organizerId);
  const base = `/api/exhibitions/${firstExhibitionId}/floor-plan-layouts`;

  const created = await api(base, token, { method: "POST", body: JSON.stringify({ name: "BG Hall", canvasWidth: 1000, canvasHeight: 700 }) });
  assert.equal(created.status, 201);
  const plan = ((await created.json()) as { floorPlan: { id: string; version: number } }).floorPlan;

  const detail = async () =>
    ((await (await api(`${base}/${plan.id}`, token)).json()) as { floorPlan: Record<string, unknown> }).floorPlan;

  const initial = await detail();
  assert.equal(initial.backgroundOpacity, 100);
  assert.equal(initial.backgroundBrightness, 100);
  assert.equal(initial.backgroundFit, "contain");

  for (const bad of [{ backgroundOpacity: 0 }, { backgroundOpacity: 101 }, { backgroundBrightness: 10 }, { backgroundBrightness: 200 }, { backgroundFit: "tile" }, { backgroundOpacity: 50.5 }]) {
    const res = await api(`${base}/${plan.id}`, token, { method: "PATCH", body: JSON.stringify({ expectedVersion: plan.version, ...bad }) });
    assert.equal(res.status, 400, `rejects ${JSON.stringify(bad)}`);
  }

  const patch = await api(`${base}/${plan.id}`, token, {
    method: "PATCH",
    body: JSON.stringify({ expectedVersion: plan.version, backgroundOpacity: 40, backgroundBrightness: 130, backgroundFit: "cover" }),
  });
  assert.equal(patch.status, 200);
  const updated = await detail();
  assert.equal(updated.backgroundOpacity, 40);
  assert.equal(updated.backgroundBrightness, 130);
  assert.equal(updated.backgroundFit, "cover");

  // Removing the image clears the url without touching the display settings.
  const removed = await api(`${base}/${plan.id}`, token, { method: "PATCH", body: JSON.stringify({ expectedVersion: plan.version + 1, backgroundUrl: null }) });
  assert.equal(removed.status, 200);
  const afterRemove = await detail();
  assert.equal(afterRemove.backgroundUrl, null);
  assert.equal(afterRemove.backgroundOpacity, 40);

  // Settings survive publish, the public read, and "Edit plan" (clone).
  const stall = await createStall(baseUrl, token, firstExhibitionId, 15000);
  assert.equal(stall.status, 201);
  const added = await api(`${base}/${plan.id}/objects`, token, {
    method: "POST",
    body: JSON.stringify({ expectedVersion: plan.version + 2, stallId: stall.body.stall.id, x: 10, y: 10, width: 100, height: 100 }),
  });
  assert.equal(added.status, 201);
  const published = await api(`${base}/${plan.id}/publish`, token, { method: "POST", body: JSON.stringify({ expectedVersion: plan.version + 3 }) });
  assert.equal(published.status, 200);

  const pub = await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/floor-plan`);
  assert.equal(pub.status, 200);
  const pubBody = (await pub.json()) as { floorPlan: { backgroundOpacity: number; backgroundBrightness: number; backgroundFit: string } };
  assert.equal(pubBody.floorPlan.backgroundOpacity, 40);
  assert.equal(pubBody.floorPlan.backgroundBrightness, 130);
  assert.equal(pubBody.floorPlan.backgroundFit, "cover");

  const clone = await api(`${base}/${plan.id}/clone`, token, { method: "POST" });
  assert.equal(clone.status, 201, JSON.stringify(await clone.clone().json()));
  const cloned = ((await clone.json()) as { floorPlan: { id: string } }).floorPlan;
  const clonedDetail = ((await (await api(`${base}/${cloned.id}`, token)).json()) as { floorPlan: Record<string, unknown> }).floorPlan;
  assert.equal(clonedDetail.backgroundOpacity, 40);
  assert.equal(clonedDetail.backgroundFit, "cover");

  // A published plan is immutable, so display settings cannot be changed on it.
  const locked = await api(`${base}/${plan.id}`, token, { method: "PATCH", body: JSON.stringify({ expectedVersion: plan.version + 4, backgroundOpacity: 80 }) });
  assert.equal(locked.status, 409);
});
