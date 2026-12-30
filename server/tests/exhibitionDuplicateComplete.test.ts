import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";

// Duplicating an exhibition for its next edition dropped the cover image, stall zones, the public page's content,
// the booking add-ons and every hall's floor plan, so the organizer rebuilt the map by hand.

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

test("a duplicated exhibition keeps its cover, zones, content, add-ons and floor plans (as drafts)", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "duplicate-complete", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "growth-annual", "active");
  const sourceId = owner.firstExhibitionId;
  await prisma.exhibition.update({ where: { id: sourceId }, data: { coverImageUrl: "/uploads/covers/source.jpg" } });
  const a1 = await prisma.stall.create({ data: { exhibitionId: sourceId, code: "A-1", price: 5000, zone: "Entrance" } });
  const a2 = await prisma.stall.create({ data: { exhibitionId: sourceId, code: "A-2", price: 5000, zone: "Entrance", status: "sold", buyerName: "Sold Co" } });
  await prisma.exhibitionFAQ.create({ data: { exhibitionId: sourceId, question: "Parking?", answer: "Yes" } });
  await prisma.exhibitionHighlight.create({ data: { exhibitionId: sourceId, title: "Live demos" } });
  await prisma.exhibitionAudience.create({ data: { exhibitionId: sourceId, name: "Retailers" } });
  await prisma.exhibitionAddOn.create({ data: { exhibitionId: sourceId, name: "Extra power point", price: 500 } });

  const req = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}/api/exhibitions/${sourceId}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const hall = (await req("POST", "/halls", { name: "Hall A" })).body.hall.id as string;
  const plan = (await req("POST", "/floor-plan-layouts", { hallId: hall, name: "Hall A plan", canvasWidth: 1000, canvasHeight: 700 })).body.floorPlan as { id: string; version: number };
  const placed = await req("POST", `/floor-plan-layouts/${plan.id}/objects/bulk`, {
    expectedVersion: plan.version,
    objects: [a1, a2].map((stall, i) => ({ stallId: stall.id, x: 10 + i * 120, y: 10, width: 100, height: 60 })),
  });
  assert.equal(placed.status, 201);
  const element = await req("POST", `/floor-plan-layouts/${plan.id}/elements/bulk`, {
    expectedVersion: plan.version + 1,
    elements: [{ type: "entrance", label: "Main gate", x: 400, y: 600, width: 120, height: 40 }],
  });
  assert.equal(element.status, 201, JSON.stringify(element.body));
  assert.equal((await req("POST", `/floor-plan-layouts/${plan.id}/publish`, { expectedVersion: plan.version + 2 })).status, 200);

  const dup = await req("POST", "/duplicate");
  assert.equal(dup.status, 201, JSON.stringify(dup.body));
  const copyId = dup.body.exhibition.id as string;

  const copy = await prisma.exhibition.findUniqueOrThrow({
    where: { id: copyId },
    include: { stalls: true, faqs: true, highlights: true, audiences: true, addOns: true, halls: { include: { floorPlans: { include: { objects: true, elements: true } } } } },
  });
  assert.equal(copy.coverImageUrl, "/uploads/covers/source.jpg");
  const copiedA1 = copy.stalls.find((s) => s.code === "A-1")!;
  const copiedA2 = copy.stalls.find((s) => s.code === "A-2")!;
  assert.equal(copiedA1.zone, "Entrance", "zones are kept");
  assert.equal(copiedA2.status, "available", "the new edition starts with every stall free");
  assert.equal(copiedA2.buyerName, null);
  assert.deepEqual([copy.faqs.length, copy.highlights.length, copy.audiences.length, copy.addOns.length], [1, 1, 1, 1]);

  assert.equal(copy.halls.length, 1);
  assert.equal(copy.halls[0].name, "Hall A");
  const copiedPlan = copy.halls[0].floorPlans[0];
  assert.equal(copiedPlan.status, "draft", "nothing goes live on its own");
  assert.deepEqual(copiedPlan.objects.map((o) => o.stallId).sort(), [copiedA1.id, copiedA2.id].sort(), "placed on the copied stalls");
  assert.equal(copiedPlan.elements.length, 1);
  assert.equal(copiedPlan.elements[0].label, "Main gate");

  // The source is untouched.
  const sourcePlans = await prisma.floorPlan.count({ where: { exhibitionId: sourceId, status: "published" } });
  assert.equal(sourcePlans, 1);
});
