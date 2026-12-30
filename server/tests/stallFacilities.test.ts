import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";

// Organizers can tag a stall with facilities and a short note; exhibitors and visitors see them on the published map,
// and a duplicated exhibition keeps them. Unknown tags are refused.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("stall facilities and note are saved, validated, published and copied", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "stall-facilities", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "growth-annual", "active");
  const id = owner.firstExhibitionId;
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}/api/exhibitions/${id}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  const bad = await req("POST", "/stalls", { code: "F-0", price: 1000, features: ["jacuzzi"] });
  assert.equal(bad.status, 400);

  const created = await req("POST", "/stalls", { code: "F-1", price: 1000, features: ["water", "power", "water"], note: "  Pillar   on left " });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(created.body.stall.features, ["power", "water"]);
  assert.equal(created.body.stall.note, "Pillar on left");
  const stallId = created.body.stall.id as string;

  // Facilities stay editable even on a sold stall (only commercial fields lock).
  await prisma.stall.update({ where: { id: stallId }, data: { status: "sold", buyerName: "Sold Co" } });
  const edited = await req("PUT", `/stalls/${stallId}`, { features: ["internet"], note: null });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.deepEqual(edited.body.stall.features, ["internet"]);
  assert.equal(edited.body.stall.note, null);
  await prisma.stall.update({ where: { id: stallId }, data: { status: "available", buyerName: null } });
  await req("PUT", `/stalls/${stallId}`, { features: ["power", "two_sides_open"], note: "Corner of the hall" });

  const hall = (await req("POST", "/halls", { name: "Hall F" })).body.hall.id as string;
  const plan = (await req("POST", "/floor-plan-layouts", { hallId: hall, name: "Plan F", canvasWidth: 1000, canvasHeight: 700 })).body.floorPlan as { id: string; version: number };
  const placed = await req("POST", `/floor-plan-layouts/${plan.id}/objects/bulk`, {
    expectedVersion: plan.version,
    objects: [{ stallId, x: 10, y: 10, width: 100, height: 60 }],
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal((await req("POST", `/floor-plan-layouts/${plan.id}/publish`, { expectedVersion: plan.version + 1 })).status, 200);

  const pub = await fetch(`${baseUrl}/api/public/exhibitions/${id}/floor-plans`);
  const plans = (await pub.json()) as { floorPlans?: Array<{ objects: Array<{ stall: { features: string[]; note: string | null } }> }> };
  const stall = plans.floorPlans?.[0]?.objects[0]?.stall;
  assert.deepEqual(stall?.features, ["two_sides_open", "power"]);
  assert.equal(stall?.note, "Corner of the hall");

  const dup = await req("POST", "/duplicate");
  assert.ok(dup.status === 201 || dup.status === 200, JSON.stringify(dup.body));
  const copyId = (dup.body.exhibition?.id ?? dup.body.id) as string;
  const copied = await prisma.stall.findFirst({ where: { exhibitionId: copyId, code: "F-1" } });
  assert.deepEqual(copied?.features, ["two_sides_open", "power"]);
  assert.equal(copied?.note, "Corner of the hall");
});
