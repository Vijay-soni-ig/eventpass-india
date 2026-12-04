import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { adjustedPrice, normalizeZone } from "../src/lib/stallRules";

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

test("stall rules: price adjustment and zone normalisation", () => {
  assert.equal(adjustedPrice(10000, 10), 11000);
  assert.equal(adjustedPrice(10000, -25), 7500);
  assert.equal(adjustedPrice(999.99, 3), 1029.99);
  assert.equal(adjustedPrice(100, -100), 0);
  assert.equal(normalizeZone("  Hall   A  north "), "Hall A north");
  assert.equal(normalizeZone("   "), null);
  assert.equal(normalizeZone(null), null);
});

test("bulk update: zone, price and percent apply to free stalls and skip booked ones", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-bulk-update", ts);
  organizerIds.push(organizerId);
  const base = `/api/exhibitions/${firstExhibitionId}/stalls`;
  const stalls: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const created = await createStall(baseUrl, token, firstExhibitionId, 10000 + i);
    assert.equal(created.status, 201);
    stalls.push(created.body.stall.id);
  }
  // One stall is already sold: its commercial fields are locked.
  await prisma.stall.update({ where: { id: stalls[3] }, data: { status: "sold" } });

  const priceOf = async (id: string) => Number((await prisma.stall.findUniqueOrThrow({ where: { id } })).price);

  // Zone-only change is allowed on every stall, including the sold one.
  const zoneRes = await api(`${base}/bulk`, token, { method: "PATCH", body: JSON.stringify({ stallIds: stalls, set: { zone: "  Hall   A " } }) });
  assert.equal(zoneRes.status, 200);
  const zoneBody = (await zoneRes.json()) as { updated: number; skipped: unknown[] };
  assert.equal(zoneBody.updated, 4);
  assert.equal(zoneBody.skipped.length, 0);
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stalls[3] } })).zone, "Hall A");

  // A price change skips the sold stall and reports it.
  const priceRes = await api(`${base}/bulk`, token, { method: "PATCH", body: JSON.stringify({ stallIds: stalls, set: { price: 25000, stallType: "premium" } }) });
  assert.equal(priceRes.status, 200);
  const priceBody = (await priceRes.json()) as { updated: number; skipped: Array<{ id: string; reason: string }> };
  assert.equal(priceBody.updated, 3);
  assert.deepEqual(priceBody.skipped.map((s) => s.id), [stalls[3]]);
  assert.match(priceBody.skipped[0].reason, /keep their price/);
  assert.equal(await priceOf(stalls[0]), 25000);
  assert.equal(await priceOf(stalls[3]), 10003);
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stalls[0] } })).stallType, "premium");

  // Percent change works from each stall's own price; the zone can be cleared.
  const pctRes = await api(`${base}/bulk`, token, { method: "PATCH", body: JSON.stringify({ stallIds: stalls.slice(0, 2), adjustPricePercent: 10, set: { zone: null } }) });
  assert.equal(pctRes.status, 200);
  assert.equal(await priceOf(stalls[0]), 27500);
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stalls[0] } })).zone, null);

  // Unknown ids are reported, not fatal.
  const missing = await api(`${base}/bulk`, token, { method: "PATCH", body: JSON.stringify({ stallIds: [stalls[0], "does-not-exist"], set: { zone: "B" } }) });
  const missingBody = (await missing.json()) as { updated: number; skipped: Array<{ id: string }> };
  assert.equal(missingBody.updated, 1);
  assert.deepEqual(missingBody.skipped.map((s) => s.id), ["does-not-exist"]);
});

test("bulk update: validation", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-bulk-validate", ts + 1);
  organizerIds.push(organizerId);
  const url = `/api/exhibitions/${firstExhibitionId}/stalls/bulk`;
  const send = (body: unknown) => api(url, token, { method: "PATCH", body: JSON.stringify(body) });
  assert.equal((await send({ stallIds: ["a"] })).status, 400, "nothing to change");
  assert.equal((await send({ stallIds: [], set: { zone: "A" } })).status, 400, "no ids");
  assert.equal((await send({ stallIds: ["a"], set: { price: 10 }, adjustPricePercent: 5 })).status, 400, "price and percent together");
  assert.equal((await send({ stallIds: ["a"], adjustPricePercent: -95 })).status, 400, "too large a cut");
  assert.equal((await send({ stallIds: ["a"], set: { price: -1 } })).status, 400, "negative price");
  assert.equal((await send({ stallIds: ["a"], set: { status: "available" } })).status, 400, "workflow fields are not editable");
  assert.equal((await send({ stallIds: Array.from({ length: 501 }, (_, i) => `s${i}`), set: { zone: "A" } })).status, 400, "too many ids");
});

test("bulk delete: removes free stalls and keeps booked ones", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-bulk-delete", ts + 2);
  organizerIds.push(organizerId);
  const base = `/api/exhibitions/${firstExhibitionId}/stalls`;
  const ids: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const created = await createStall(baseUrl, token, firstExhibitionId, 12000 + i);
    assert.equal(created.status, 201);
    ids.push(created.body.stall.id);
  }
  await prisma.stall.update({ where: { id: ids[0] }, data: { status: "reserved" } });

  const res = await api(`${base}/bulk-delete`, token, { method: "POST", body: JSON.stringify({ stallIds: [...ids, "nope"] }) });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { deleted: number; skipped: Array<{ id: string }> };
  assert.equal(body.deleted, 3);
  assert.deepEqual(body.skipped.map((s) => s.id).sort(), [ids[0], "nope"].sort());
  assert.equal(await prisma.stall.count({ where: { id: { in: ids } } }), 1);
  assert.ok(await prisma.stall.findUnique({ where: { id: ids[0] } }), "the reserved stall survives");

  assert.equal((await api(`${base}/bulk-delete`, token, { method: "POST", body: JSON.stringify({ stallIds: [] }) })).status, 400);
});

test("bulk operations: another organizer gets 404 and nothing changes", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "stall-bulk-owner", ts + 3);
  const outsider = await bootstrapOrganizer(baseUrl, "stall-bulk-outsider", ts + 4);
  organizerIds.push(owner.organizerId, outsider.organizerId);
  const created = await createStall(baseUrl, owner.token, owner.firstExhibitionId, 9000);
  const id = created.body.stall.id as string;
  const base = `/api/exhibitions/${owner.firstExhibitionId}/stalls`;

  const update = await api(`${base}/bulk`, outsider.token, { method: "PATCH", body: JSON.stringify({ stallIds: [id], set: { price: 1 } }) });
  assert.equal(update.status, 404);
  const del = await api(`${base}/bulk-delete`, outsider.token, { method: "POST", body: JSON.stringify({ stallIds: [id] }) });
  assert.equal(del.status, 404);
  const row = await prisma.stall.findUniqueOrThrow({ where: { id } });
  assert.equal(Number(row.price), 9000);
});
