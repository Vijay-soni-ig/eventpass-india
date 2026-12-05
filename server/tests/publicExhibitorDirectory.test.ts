import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";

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
  return fetch(`${baseUrl}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
}

test("public directory: search by company, stall codes, and exhibitor names on the public map (confirmed only)", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "public-directory", ts);
  organizerIds.push(organizerId);

  const stallIds: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const stall = await createStall(baseUrl, token, firstExhibitionId, 6000 + i);
    assert.equal(stall.status, 201);
    stallIds.push(stall.body.stall.id);
  }
  const base = `/api/exhibitions/${firstExhibitionId}/floor-plan-layouts`;
  const created = await api(base, token, { method: "POST", body: JSON.stringify({ name: "Dir Hall", canvasWidth: 1000, canvasHeight: 700 }) });
  const plan = ((await created.json()) as { floorPlan: { id: string; version: number } }).floorPlan;
  let version = plan.version;
  for (const [i, stallId] of stallIds.entries()) {
    assert.equal((await api(`${base}/${plan.id}/objects`, token, { method: "POST", body: JSON.stringify({ expectedVersion: version, stallId, x: 10 + i * 150, y: 10, width: 100, height: 100 }) })).status, 201);
    version += 1;
  }
  assert.equal((await api(`${base}/${plan.id}/publish`, token, { method: "POST", body: JSON.stringify({ expectedVersion: version }) })).status, 200);

  const confirmed = await applyAsExhibitor(baseUrl, firstExhibitionId, "dir-confirmed", ts);
  const unconfirmed = await applyAsExhibitor(baseUrl, firstExhibitionId, "dir-unconfirmed", ts + 1);
  await approveParticipation(baseUrl, token, firstExhibitionId, confirmed.participationId);
  await approveParticipation(baseUrl, token, firstExhibitionId, unconfirmed.participationId);

  const give = async (participationId: string, stallId: string, status: "confirmed" | "payment_pending", company: string) => {
    const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } });
    await prisma.exhibitorBusiness.update({ where: { id: participation.exhibitorBusinessId }, data: { companyName: company } });
    await prisma.exhibitionExhibitor.update({ where: { id: participationId }, data: { status, confirmedAt: status === "confirmed" ? new Date() : null } });
    await prisma.stall.update({ where: { id: stallId }, data: { status: "sold", exhibitionExhibitorId: participationId } });
  };
  await give(confirmed.participationId, stallIds[0], "confirmed", "Zenith Robotics");
  await give(unconfirmed.participationId, stallIds[1], "payment_pending", "Quiet Pending Co");

  // Directory: confirmed exhibitors only, with their stall codes.
  const dir = (await (await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/exhibitors`)).json()) as { total: number; exhibitors: Array<{ business: { companyName: string }; stalls: Array<{ id: string; code: string }> }> };
  assert.equal(dir.total, 1);
  assert.equal(dir.exhibitors[0].business.companyName, "Zenith Robotics");
  assert.deepEqual(dir.exhibitors[0].stalls.map((s) => s.id), [stallIds[0]]);

  // Search runs on the server and is case-insensitive; a miss returns nothing.
  const hit = (await (await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/exhibitors?q=zenith`)).json()) as { total: number };
  assert.equal(hit.total, 1);
  const miss = (await (await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/exhibitors?q=nobody`)).json()) as { total: number; exhibitors: unknown[] };
  assert.equal(miss.total, 0);
  assert.equal(miss.exhibitors.length, 0);
  const pendingHit = (await (await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/exhibitors?q=quiet`)).json()) as { total: number };
  assert.equal(pendingHit.total, 0, "an unconfirmed exhibitor never appears, even when searched by name");

  // The public map names the exhibitor of a sold stall, but only for confirmed exhibitors.
  const pub = (await (await fetch(`${baseUrl}/api/public/exhibitions/${firstExhibitionId}/floor-plan`)).json()) as {
    floorPlan: { objects: Array<{ stallId: string; stall: { status: string; exhibitor?: { name: string } | null } }> };
  };
  const byStall = new Map(pub.floorPlan.objects.map((o) => [o.stallId, o.stall]));
  assert.equal(byStall.get(stallIds[0])?.status, "sold");
  assert.equal(byStall.get(stallIds[0])?.exhibitor?.name, "Zenith Robotics");
  assert.equal(byStall.get(stallIds[1])?.exhibitor, undefined, "a pending exhibitor is not named");
  assert.equal(byStall.get(stallIds[2])?.exhibitor, undefined);
  assert.ok(!JSON.stringify(pub).includes("Quiet Pending Co"));
});
