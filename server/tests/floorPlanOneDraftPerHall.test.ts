import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

// A hall has one draft floor plan. The editor only ever opens one draft, so a second one used to hide the first
// (and every stall placed on it). A new draft now replaces the hall's current draft, which is archived, not lost.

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

test("a new draft archives the hall's previous draft; the database allows only one draft per hall", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "fp-one-draft", ts);
  organizerIds.push(organizerId);
  const base = `/api/exhibitions/${firstExhibitionId}/floor-plan-layouts`;
  const create = (name: string) =>
    fetch(`${baseUrl}${base}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, canvasWidth: 1000, canvasHeight: 700 }),
    });

  const first = await create("First draft");
  assert.equal(first.status, 201);
  const firstPlan = ((await first.json()) as { floorPlan: { id: string; hallId: string } }).floorPlan;

  const second = await create("Second draft");
  assert.equal(second.status, 201);
  const secondBody = (await second.json()) as { floorPlan: { id: string }; archivedDraftIds: string[] };
  assert.deepEqual(secondBody.archivedDraftIds, [firstPlan.id]);

  const plans = await prisma.floorPlan.findMany({ where: { hallId: firstPlan.hallId }, select: { id: true, status: true } });
  assert.deepEqual(plans.filter((plan) => plan.status === "draft").map((plan) => plan.id), [secondBody.floorPlan.id]);
  assert.equal(plans.find((plan) => plan.id === firstPlan.id)?.status, "archived", "the old draft is kept, archived");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "floor_plan.archived", entityId: firstPlan.id } }));

  // The database refuses a second draft in the same hall even if a request got around the route.
  await assert.rejects(
    prisma.$executeRaw(Prisma.sql`
      INSERT INTO "floor_plans" (id, "exhibitionId", "hallId", name, status, version, "canvasWidth", "canvasHeight", "updatedAt")
      VALUES (${crypto.randomUUID()}, ${firstExhibitionId}, ${firstPlan.hallId}, ${"Sneaky draft"}, 'draft', 1, 1000, 700, CURRENT_TIMESTAMP)
    `),
  );
  assert.equal(await prisma.floorPlan.count({ where: { hallId: firstPlan.hallId, status: "draft" } }), 1);

  // Two drafts created at the same moment end with exactly one draft.
  const [a, b] = await Promise.all([create("Race A"), create("Race B")]);
  assert.deepEqual([a.status, b.status], [201, 201]);
  assert.equal(await prisma.floorPlan.count({ where: { hallId: firstPlan.hallId, status: "draft" } }), 1);
});
