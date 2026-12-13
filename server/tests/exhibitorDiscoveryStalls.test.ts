import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * Exhibitor discovery data: stall summaries on the list, price/state filters, the per-event stall
 * type breakdown, filter options, and organizer contact on the public event detail.
 */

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

const getJson = async (path: string) => {
  const res = await fetch(`${baseUrl}${path}`);
  return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/** An organizer, a public live exhibition (with its linked Event) and three stalls: 3000, 5000, 9000. */
async function setUp(label: string) {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, label, ts);
  organizerIds.push(organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: firstExhibitionId }, select: { eventId: true, name: true } });
  assert.ok(exhibition.eventId, "the fixture exhibition is linked to an Event");
  const stallIds: string[] = [];
  for (const price of [3000, 5000, 9000]) {
    const created = await createStall(baseUrl, token, firstExhibitionId, price);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    stallIds.push(created.body.stall.id);
  }
  await prisma.stall.update({ where: { id: stallIds[0] }, data: { stallType: "corner", size: "3m x 3m" } });
  await prisma.stall.update({ where: { id: stallIds[1] }, data: { stallType: "corner", size: "3m x 3m" } });
  await prisma.stall.update({ where: { id: stallIds[2] }, data: { stallType: "island", size: "6m x 6m" } });
  const title = (await prisma.event.findUniqueOrThrow({ where: { id: exhibition.eventId! }, select: { title: true } })).title;
  return { organizerId, exhibitionId: firstExhibitionId, eventId: exhibition.eventId!, stallIds, title };
}

const search = (title: string, extra = "") => `/api/public/events?exhibitorEligible=true&q=${encodeURIComponent(title)}${extra}`;

test("exhibitor discovery lists each exhibition with its cheapest free stall and how many are left", async () => {
  const ctx = await setUp("summary");
  const first = await getJson(search(ctx.title));
  assert.equal(first.status, 200);
  const item = first.body.events.find((event: { id: string }) => event.id === ctx.eventId);
  assert.ok(item, "the exhibition is listed");
  assert.deepEqual(item.stallSummary, { startingPrice: 3000, available: 3, total: 3 });

  // Availability follows the stall status, the same source the picker uses.
  await prisma.stall.update({ where: { id: ctx.stallIds[0] }, data: { status: "reserved" } });
  await prisma.stall.update({ where: { id: ctx.stallIds[2] }, data: { status: "sold" } });
  const after = (await getJson(search(ctx.title))).body.events.find((event: { id: string }) => event.id === ctx.eventId);
  assert.deepEqual(after.stallSummary, { startingPrice: 5000, available: 1, total: 3 }, "the price and count move as stalls are taken");

  await prisma.stall.updateMany({ where: { id: { in: ctx.stallIds } }, data: { status: "sold" } });
  const soldOut = (await getJson(search(ctx.title))).body.events.find((event: { id: string }) => event.id === ctx.eventId);
  assert.deepEqual(soldOut.stallSummary, { startingPrice: null, available: 0, total: 3 }, "a sold-out exhibition has no starting price");
});

test("the stall summary is only attached to exhibitor discovery, never to the plain public list", async () => {
  const ctx = await setUp("plainlist");
  const plain = await getJson(`/api/public/events?q=${encodeURIComponent(ctx.title)}`);
  const item = plain.body.events.find((event: { id: string }) => event.id === ctx.eventId);
  assert.ok(item);
  assert.equal("stallSummary" in item, false);
});

test("price filters match on a bookable stall in the band and reject nonsense", async () => {
  const ctx = await setUp("price");
  const has = async (extra: string) => (await getJson(search(ctx.title, extra))).body.events.some((event: { id: string }) => event.id === ctx.eventId);

  assert.equal(await has("&minPrice=2000&maxPrice=3500"), true, "3000 falls in the band");
  assert.equal(await has("&minPrice=6000"), true, "9000 is above 6000");
  assert.equal(await has("&maxPrice=4000"), true);
  assert.equal(await has("&minPrice=10000"), false, "nothing costs 10000 or more");
  assert.equal(await has("&maxPrice=2000"), false, "nothing costs 2000 or less");
  assert.equal(await has("&minPrice=3500&maxPrice=4500"), false, "no stall priced inside the band");

  // A sold stall no longer counts toward the band.
  await prisma.stall.update({ where: { id: ctx.stallIds[0] }, data: { status: "sold" } });
  assert.equal(await has("&minPrice=2000&maxPrice=3500"), false, "a sold stall cannot satisfy a price filter");

  assert.equal((await getJson(search(ctx.title, "&minPrice=500&maxPrice=100"))).status, 400, "min above max");
  assert.equal((await getJson(search(ctx.title, "&minPrice=-5"))).status, 400);
  assert.equal((await getJson(search(ctx.title, "&maxPrice=abc"))).status, 400);
});

test("the state filter only returns events whose active venue is in that state", async () => {
  const ctx = await setUp("state");
  const has = async (extra: string) => (await getJson(search(ctx.title, extra))).body.events.some((event: { id: string }) => event.id === ctx.eventId);
  assert.equal(await has("&state=Atlantis"), false, "no venue in that state");
  assert.equal(await has(""), true, "without the filter the event is listed");
});

test("stalls-summary groups an event's stalls by type and size, cheapest first", async () => {
  const ctx = await setUp("types");
  const res = await getJson(`/api/public/events/${ctx.eventId}/stalls-summary`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.summary, { startingPrice: 3000, available: 3, total: 3 });
  assert.equal(res.body.types.length, 2);
  assert.deepEqual(res.body.types[0], { stallType: "corner", size: "3m x 3m", priceFrom: 3000, priceTo: 5000, available: 2, total: 2 });
  assert.deepEqual(res.body.types[1], { stallType: "island", size: "6m x 6m", priceFrom: 9000, priceTo: 9000, available: 1, total: 1 });

  await prisma.stall.update({ where: { id: ctx.stallIds[1] }, data: { status: "reserved" } });
  const after = await getJson(`/api/public/events/${ctx.eventId}/stalls-summary`);
  assert.equal(after.body.types[0].available, 1);
  assert.equal(after.body.types[0].total, 2, "the total keeps counting taken stalls");
});

test("stalls-summary hides private, draft and unknown events identically (404) and is empty for stall-less events", async () => {
  const ctx = await setUp("hidden");
  assert.equal((await getJson("/api/public/events/does-not-exist/stalls-summary")).status, 404);

  await prisma.event.update({ where: { id: ctx.eventId }, data: { visibility: "private" } });
  assert.equal((await getJson(`/api/public/events/${ctx.eventId}/stalls-summary`)).status, 404, "private");
  await prisma.event.update({ where: { id: ctx.eventId }, data: { visibility: "public", status: "DRAFT" } });
  assert.equal((await getJson(`/api/public/events/${ctx.eventId}/stalls-summary`)).status, 404, "draft");
  await prisma.event.update({ where: { id: ctx.eventId }, data: { status: "PUBLISHED", archivedAt: new Date() } });
  assert.equal((await getJson(`/api/public/events/${ctx.eventId}/stalls-summary`)).status, 404, "archived");

  const standalone = await prisma.event.create({
    data: { organizerId: ctx.organizerId, ownerId: (await prisma.organizerMembership.findFirstOrThrow({ where: { organizerId: ctx.organizerId } })).userId, title: `Standalone ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public" },
  });
  const empty = await getJson(`/api/public/events/${standalone.id}/stalls-summary`);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { summary: { startingPrice: null, available: 0, total: 0 }, types: [] });
});

test("the public event detail exposes the organizer's published contact, and nothing private", async () => {
  const ctx = await setUp("contact");
  await prisma.organizer.update({ where: { id: ctx.organizerId }, data: { publicEmail: "hello@example.org", publicPhone: "+91 79 5550 1234" } });
  const detail = await getJson(`/api/public/events/${ctx.eventId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.event.organizer.publicEmail, "hello@example.org");
  assert.equal(detail.body.event.organizer.publicPhone, "+91 79 5550 1234");
  const organizerKeys = Object.keys(detail.body.event.organizer);
  for (const secret of ["gst", "pan", "bankAccountName", "kycStatus"]) assert.ok(!organizerKeys.includes(secret), `${secret} must not be public`);
  assert.equal(detail.body.event.organizer.verified, false, "only a yes/no verified flag is public");
  await prisma.organizer.update({ where: { id: ctx.organizerId }, data: { kycStatus: "verified" } });
  const again = await getJson(`/api/public/events/${ctx.eventId}`);
  assert.equal(again.body.event.organizer.verified, true);
});

test("Free-plan event pages carry the Made with ExhibitTix flag; a paid plan hides it without exposing the plan", async () => {
  const ctx = await setUp("badge");
  const free = await getJson(`/api/public/events/${ctx.eventId}`);
  assert.equal(free.status, 200);
  assert.equal(free.body.event.madeWithBadge, true, "a Free organizer shows the badge");
  assert.ok(!("plan" in free.body.event) && !("plan" in free.body.event.organizer), "the plan itself is not public");

  const sub = await prisma.subscription.findFirstOrThrow({ where: { organizerId: ctx.organizerId }, orderBy: { createdAt: "desc" } });
  await prisma.subscription.update({ where: { id: sub.id }, data: { planId: "plan-basic", status: "active", currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
  const paid = await getJson(`/api/public/events/${ctx.eventId}`);
  assert.equal(paid.body.event.madeWithBadge, false, "Basic hides the badge");

  // A paid plan whose period is over is back on Free limits, so the badge returns.
  await prisma.subscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: new Date(Date.now() - 86_400_000) } });
  const lapsed = await getJson(`/api/public/events/${ctx.eventId}`);
  assert.equal(lapsed.body.event.madeWithBadge, true, "a lapsed paid plan shows it again");
});

test("event-filters returns real cities, states and the bookable price range", async () => {
  const ctx = await setUp("filters");
  const res = await getJson("/api/public/event-filters");
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.cities) && Array.isArray(res.body.states));
  assert.ok(res.body.cities.includes("Test City"), "a city of an eligible event is offered");
  assert.equal(typeof res.body.priceBounds.min, "number");
  assert.ok(res.body.priceBounds.min <= 3000 && res.body.priceBounds.max >= 9000, "bounds cover the fixture's free stalls");
  assert.ok(ctx.eventId);

  // No login needed, and nothing but filter options is returned.
  assert.deepEqual(Object.keys(res.body).sort(), ["cities", "priceBounds", "states"]);
});
