import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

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

const call = (token: string, method: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}/api/exhibitions${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("a disabled FLOOR_PLAN module blocks the floor-plan and hall APIs for a linked exhibition, and nobody else can probe it", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "fp-gate-owner", ts);
  const other = await bootstrapOrganizer(baseUrl, "fp-gate-other", ts);
  organizerIds.push(owner.organizerId, other.organizerId);
  const exhibitionId = owner.firstExhibitionId;

  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId, "a newly created exhibition must be linked to an Event");
  const eventId = exhibition.eventId;
  const setModule = (enabled: boolean) =>
    prisma.eventModuleEnablement.upsert({
      where: { eventId_moduleType: { eventId, moduleType: "FLOOR_PLAN" } },
      create: { eventId, moduleType: "FLOOR_PLAN", enabled },
      update: { enabled },
    });

  // Module on (default): normal behaviour.
  await setModule(true);
  assert.equal((await call(owner.token, "GET", `/${exhibitionId}/floor-plan-layouts`)).status, 200);
  assert.equal((await call(owner.token, "GET", `/${exhibitionId}/halls`)).status, 200);

  // Module off: every kind of call is refused on the server.
  await setModule(false);
  const fakePlan = "00000000-0000-4000-8000-000000000000";
  const blocked: Array<[string, string, unknown?]> = [
    ["GET", `/${exhibitionId}/floor-plan-layouts`],
    ["GET", `/${exhibitionId}/floor-plan-layouts/${fakePlan}`],
    ["POST", `/${exhibitionId}/floor-plan-layouts`, {}],
    ["POST", `/${exhibitionId}/floor-plan-layouts/${fakePlan}/draw-stalls`, {}],
    ["POST", `/${exhibitionId}/floor-plan-layouts/${fakePlan}/publish`, {}],
    ["GET", `/${exhibitionId}/halls`],
    ["POST", `/${exhibitionId}/halls`, { name: "Hall X" }],
  ];
  for (const [method, path, body] of blocked) {
    const res = await call(owner.token, method, path, body);
    assert.equal(res.status, 409, `${method} ${path} must be refused when FLOOR_PLAN is disabled`);
    assert.equal((await res.json()).code, "EVENT_MODULE_DISABLED");
  }

  // Another organizer must still get the ordinary 404: the disabled module must not reveal this exhibition.
  const probe = await call(other.token, "GET", `/${exhibitionId}/floor-plan-layouts`);
  assert.equal(probe.status, 404);

  // Legacy exhibition with no linked Event is unaffected by any module state.
  await prisma.exhibition.update({ where: { id: exhibitionId }, data: { eventId: null } });
  assert.equal((await call(owner.token, "GET", `/${exhibitionId}/floor-plan-layouts`)).status, 200);

  // Relink and re-enable: back to normal.
  await prisma.exhibition.update({ where: { id: exhibitionId }, data: { eventId } });
  await setModule(true);
  assert.equal((await call(owner.token, "GET", `/${exhibitionId}/floor-plan-layouts`)).status, 200);
});
