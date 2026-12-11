import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall, cleanupOrphanPayments } from "./helpers/phase21bFixtures";
import { RESERVATION_EXPIRY_MS } from "../src/lib/stallReservationExpiry";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrphanPayments();
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

async function setup(label: string, offset: number) {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, label, ts + offset);
  organizerIds.push(organizerId);
  const stalls = [];
  for (const code of ["A-1", "A-2", "A-3"]) {
    stalls.push(await prisma.stall.create({ data: { exhibitionId: firstExhibitionId, code, price: 5000 } }));
  }
  const base = `/api/exhibitions/${firstExhibitionId}`;
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  const hall = (await req("POST", "/halls", { name: "Hall A" })).body.hall.id as string;
  const created = await req("POST", "/floor-plan-layouts", { hallId: hall, name: "Plan", canvasWidth: 1000, canvasHeight: 700 });
  const plan = created.body.floorPlan as { id: string; version: number };
  const placed = await req("POST", `/floor-plan-layouts/${plan.id}/objects/bulk`, {
    expectedVersion: plan.version,
    objects: stalls.map((stall, i) => ({ stallId: stall.id, x: 10 + i * 120, y: 10, width: 100, height: 60 })),
  });
  assert.equal(placed.status, 201);
  assert.equal((await req("POST", `/floor-plan-layouts/${plan.id}/publish`, { expectedVersion: plan.version + 1 })).status, 200);

  /** A new draft of the live plan without the given stalls. */
  const draftWithout = async (stallIds: string[]) => {
    const clone = await req("POST", `/floor-plan-layouts/${plan.id}/clone`);
    assert.equal(clone.status, 201);
    const draft = clone.body.floorPlan as { id: string; version: number };
    const detail = (await req("GET", `/floor-plan-layouts/${draft.id}`)).body as { objects: Array<{ id: string; stallId: string }> };
    const objectIds = detail.objects.filter((o) => stallIds.includes(o.stallId)).map((o) => o.id);
    const removed = await req("POST", `/floor-plan-layouts/${draft.id}/objects/bulk-delete`, { expectedVersion: draft.version, objectIds });
    assert.equal(removed.status, 200);
    return { id: draft.id, version: draft.version + 1 };
  };
  return { token, exhibitionId: firstExhibitionId, hall, stalls, req, draftWithout };
}

test("a draft that leaves out a reserved or sold stall from the live plan can't be published", async () => {
  const ctx = await setup("fp-publish-booked", 1);
  const [a1, a2, a3] = ctx.stalls;
  await prisma.stall.update({ where: { id: a1.id }, data: { status: "sold" } });
  await prisma.stall.update({ where: { id: a2.id }, data: { status: "reserved", reservedAt: new Date() } });

  const draft = await ctx.draftWithout([a1.id, a2.id, a3.id]);
  const refused = await ctx.req("POST", `/floor-plan-layouts/${draft.id}/publish`, { expectedVersion: draft.version });
  assert.equal(refused.status, 400, "a plan with no stalls is refused first");

  // Put the free stall back: the two booked ones are still missing.
  const placeA3 = await ctx.req("POST", `/floor-plan-layouts/${draft.id}/objects`, { expectedVersion: draft.version, stallId: a3.id, x: 10, y: 10, width: 100, height: 60 });
  assert.equal(placeA3.status, 201);
  const blocked = await ctx.req("POST", `/floor-plan-layouts/${draft.id}/publish`, { expectedVersion: draft.version + 1 });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, "BOOKED_STALLS_NOT_PLACED");
  assert.deepEqual(blocked.body.stalls, ["A-1", "A-2"]);
  assert.match(blocked.body.error, /Stalls A-1, A-2 are reserved or sold on the live plan/);

  // Placed again, the draft publishes.
  const back = await ctx.req("POST", `/floor-plan-layouts/${draft.id}/objects/bulk`, {
    expectedVersion: draft.version + 1,
    objects: [a1, a2].map((stall, i) => ({ stallId: stall.id, x: 200 + i * 120, y: 200, width: 100, height: 60 })),
  });
  assert.equal(back.status, 201);
  assert.equal((await ctx.req("POST", `/floor-plan-layouts/${draft.id}/publish`, { expectedVersion: draft.version + 2 })).status, 200);
});

test("a free stall can be dropped, and a reservation that lapsed doesn't block publishing or deleting the hall", async () => {
  const ctx = await setup("fp-publish-lapsed", 2);
  const [a1, a2] = ctx.stalls;

  const exhibitor = await applyAsExhibitor(baseUrl, ctx.exhibitionId, "fp-publish-lapsed-x", ts);
  assert.equal((await approveParticipation(baseUrl, ctx.token, ctx.exhibitionId, exhibitor.participationId)).status, 200);
  const select = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, a1.id);
  assert.equal(select.status, 200, JSON.stringify(select.body));
  await prisma.stall.update({ where: { id: a1.id }, data: { reservedAt: new Date(Date.now() - RESERVATION_EXPIRY_MS - 60_000) } });

  const draft = await ctx.draftWithout([a1.id, a2.id]);
  const published = await ctx.req("POST", `/floor-plan-layouts/${draft.id}/publish`, { expectedVersion: draft.version });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: a1.id } })).status, "available");

  // Same for deleting the hall: put a lapsed reservation on its live plan first.
  const again = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, ctx.stalls[2].id);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  const blocked = await ctx.req("DELETE", `/halls/${ctx.hall}`);
  assert.equal(blocked.status, 409, "a live reservation still blocks it");
  await prisma.stall.update({ where: { id: ctx.stalls[2].id }, data: { reservedAt: new Date(Date.now() - RESERVATION_EXPIRY_MS - 60_000) } });
  assert.equal((await ctx.req("DELETE", `/halls/${ctx.hall}`)).status, 200);
});
