import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

// Looks at a hall map are counted as plain totals per hall, so the organizer sees how much the 3D view is used.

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

test("looks at a published hall map are counted by hall, also across plan versions, and shown to its organizer only", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "map-views", ts);
  const other = await bootstrapOrganizer(baseUrl, "map-views-other", ts + 1);
  organizerIds.push(owner.organizerId, other.organizerId);
  const exhibitionId = owner.firstExhibitionId;
  const hall = await prisma.exhibitionHall.create({ data: { exhibitionId, name: `Views hall ${ts}` } });
  const plan = (name: string, status: "draft" | "published" | "archived") =>
    prisma.floorPlan.create({ data: { exhibitionId, hallId: hall.id, name, status, canvasWidth: 1000, canvasHeight: 700 } });
  const first = await plan("First", "published");
  const draft = await plan("Next", "draft");

  const look = (id: string, kind: string) => fetch(`${baseUrl}/api/public/floor-plans/${id}/views/${kind}`, { method: "POST" }).then((r) => r.status);
  const detail = (id: string, token: string) =>
    fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/floor-plan-layouts/${id}`, { headers: { Authorization: `Bearer ${token}` } });
  const views = async (id: string) => ((await (await detail(id, owner.token)).json()) as { mapViews: unknown }).mapViews;

  assert.deepEqual(await views(first.id), { total: 0, in3d: 0 });
  assert.deepEqual(await Promise.all([look(first.id, "map"), look(first.id, "map"), look(first.id, "3d")]), [204, 204, 204]);
  // Nothing is counted, and nothing given away, for a plan that is not public, an unknown one or an unknown kind.
  assert.deepEqual(await Promise.all([look(draft.id, "map"), look(crypto.randomUUID(), "map"), look("nope", "map"), look(first.id, "vr")]), [204, 204, 204, 204]);
  assert.deepEqual(await views(first.id), { total: 2, in3d: 1 });

  // A new version goes live: the hall's count goes on.
  await prisma.floorPlan.update({ where: { id: first.id }, data: { status: "archived" } });
  await prisma.floorPlan.update({ where: { id: draft.id }, data: { status: "published" } });
  await look(draft.id, "map");
  assert.deepEqual(await views(draft.id), { total: 3, in3d: 1 });

  assert.equal((await detail(draft.id, other.token)).status, 404);
});
