import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";
import { FEATURED_EXHIBITOR_PACKS, FEATURED_PACKS, featuredExhibitorPack, featuredPack } from "../src/lib/featuredPacks";
import { expireFeaturedListings } from "../src/lib/featuredSettlement";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const paymentIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.featuredListing.deleteMany({ where: { OR: [{ organizerId: { in: organizerIds } }, { exhibitorBusiness: { companyName: { contains: "Featx" } } }] } });
  await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const json = (body: unknown) => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const api = (path: string, token: string, init: RequestInit = {}) => fetch(`${baseUrl}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });

async function publishedEventFor(exhibitionId: string) {
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId);
  await prisma.event.update({ where: { id: exhibition.eventId! }, data: { status: "PUBLISHED", visibility: "public", archivedAt: null, endDate: new Date(Date.now() + 20 * 86_400_000) } });
  return exhibition.eventId!;
}

type PublicEvent = { id: string; featured: boolean };
const publicList = async () => ((await (await fetch(`${baseUrl}/api/public/events?limit=50`)).json()) as { events: PublicEvent[] }).events;

test("pack prices are fixed on the server", () => {
  assert.deepEqual(FEATURED_PACKS.map((p) => [p.id, p.days, p.amount]), [["week", 7, 1499], ["fortnight", 14, 2499], ["month", 30, 3999]]);
  assert.equal(featuredPack("year"), null);
});

test("featured listing: pay, go first with a badge, one at a time, refund, expiry", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "feat-owner", ts);
  const rival = await bootstrapOrganizer(baseUrl, "feat-rival", ts + 1);
  organizerIds.push(owner.organizerId, rival.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const rivalEventId = await publishedEventFor(rival.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  const card = (await (await api("/api/organizer/featured", owner.token)).json()) as { packs: unknown[]; events: Array<{ id: string }>; canPay: boolean };
  assert.equal(card.packs.length, 3);
  assert.ok(card.events.some((e) => e.id === eventId));
  assert.equal(card.canPay, true);

  // The browser names a pack, never a price; unknown packs, other people's events and bad ids are refused.
  assert.equal((await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId, packId: "forever" }) })).status, 400);
  assert.equal((await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId: rivalEventId, packId: "week" }) })).status, 404, "someone else's event");
  assert.equal((await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ packId: "week" }) })).status, 400);

  const started = await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId, packId: "week", amount: 1 }) });
  assert.equal(started.status, 201, JSON.stringify(await started.clone().json()));
  const first = (await started.json()) as { listingId: string; payment: { id: string; amount: string } };
  paymentIds.push(first.payment.id);
  assert.equal(Number(first.payment.amount), 1499);
  assert.equal((await publicList()).find((e) => e.id === eventId)?.featured ?? false, false, "not featured before it is paid");

  const complete = (paymentId: string, outcome: "success" | "failure") => api(`/api/payments/${paymentId}/mock-complete`, owner.token, { method: "POST", ...json({ outcome }) });
  assert.equal((await complete(first.payment.id, "failure")).status, 200);
  assert.equal((await prisma.featuredListing.findUniqueOrThrow({ where: { id: first.listingId } })).status, "AWAITING_PAYMENT");
  const again = (await (await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId, packId: "week" }) })).json()) as { listingId: string; payment: { id: string } };
  assert.notEqual(again.listingId, first.listingId, "a failed attempt is replaced by a new listing");
  assert.equal((await prisma.featuredListing.findUniqueOrThrow({ where: { id: first.listingId } })).status, "EXPIRED");
  const resumed = (await (await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId, packId: "week" }) })).json()) as { listingId: string; payment: { id: string } };
  assert.equal(resumed.payment.id, again.payment.id, "paying again before it fails resumes the open attempt");
  assert.equal((await complete(again.payment.id, "success")).status, 200);
  const live = await prisma.featuredListing.findUniqueOrThrow({ where: { id: again.listingId } });
  assert.equal(live.status, "ACTIVE");
  assert.ok(live.startsAt && live.endsAt && Math.round((live.endsAt.getTime() - live.startsAt.getTime()) / 86_400_000) === 7);

  const list = await publicList();
  assert.equal(list[0].id, eventId, "featured events come first");
  assert.equal(list[0].featured, true);
  assert.ok(list.filter((e) => e.id !== eventId).every((e) => !e.featured || e.id === eventId));
  assert.equal(new Set(list.map((e) => e.id)).size, list.length, "no event is listed twice");

  assert.equal((await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId, packId: "month" }) })).status, 409, "already featured");
  assert.equal((await api(`/api/payments/${again.payment.id}`, rival.token)).status, 404, "another organizer cannot read the payment");

  // The admin can return the money in full; the event stops being featured.
  const key = `feat-refund-${ts}`;
  const refunded = await api(`/api/platform/featured-listings/${again.listingId}/refund`, admin, { method: "POST", ...json({ reason: "ADMINISTRATIVE", reasonNote: "Requested by organizer", idempotencyKey: key }) });
  assert.equal(refunded.status, 201, JSON.stringify(await refunded.clone().json()));
  const refundRow = await prisma.refund.findFirstOrThrow({ where: { paymentId: again.payment.id } });
  if (refundRow.status !== "SUCCEEDED") {
    assert.equal((await api(`/api/platform/featured-listings/${again.listingId}/refunds/${refundRow.id}/mock-complete`, admin, { method: "POST", ...json({ outcome: "success" }) })).status, 200);
  }
  assert.equal((await prisma.featuredListing.findUniqueOrThrow({ where: { id: again.listingId } })).status, "REFUNDED");
  assert.equal((await publicList()).find((e) => e.id === eventId)?.featured ?? false, false);
  assert.equal((await api(`/api/platform/featured-listings/${again.listingId}/refund`, admin, { method: "POST", ...json({ reason: "OTHER", reasonNote: "again", idempotencyKey: `${key}-2` }) })).status, 409);
  assert.equal((await api("/api/platform/featured-listings", owner.token)).status, 403, "admin only");

  // A finished run, or an unpaid attempt past its window, expires.
  const stale = await prisma.featuredListing.create({ data: { organizerId: owner.organizerId, eventId, days: 7, amount: 1499, status: "ACTIVE", startsAt: new Date(Date.now() - 9 * 86_400_000), endsAt: new Date(Date.now() - 86_400_000) } });
  const unpaid = await prisma.featuredListing.create({ data: { organizerId: owner.organizerId, eventId, days: 7, amount: 1499, payBy: new Date(Date.now() - 60_000) } });
  assert.ok((await expireFeaturedListings()) >= 2);
  assert.equal((await prisma.featuredListing.findUniqueOrThrow({ where: { id: stale.id } })).status, "EXPIRED");
  assert.equal((await prisma.featuredListing.findUniqueOrThrow({ where: { id: unpaid.id } })).status, "EXPIRED");
});

test("exhibitor pack prices are fixed on the server", () => {
  assert.deepEqual(FEATURED_EXHIBITOR_PACKS.map((p) => [p.id, p.days, p.amount]), [["month", 30, 999], ["quarter", 90, 2499], ["half", 180, 3999]]);
  assert.equal(featuredExhibitorPack("week"), null);
});

test("featured exhibitor: must be listed, pay, first in the directory, one at a time, refund", async () => {
  const org = await bootstrapOrganizer(baseUrl, "featx-org", ts + 10);
  organizerIds.push(org.organizerId);
  const a = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "featx-a", ts + 10);
  const b = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "featx-b", ts + 10);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const bizA = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: a.userId } });
  const bizB = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: b.userId } });
  // A sorts before B by name, so B is first only when it is featured.
  await prisma.exhibitorBusiness.update({ where: { id: bizA.id }, data: { companyName: `AAA Featx ${ts}` } });
  await prisma.exhibitorBusiness.update({ where: { id: bizB.id }, data: { companyName: `ZZZ Featx ${ts}` } });
  const buy = (token: string, body: unknown) => api("/api/exhibitor/featured", token, { method: "POST", ...json(body) });

  // Not in the directory yet: refused.
  const early = await buy(b.token, { packId: "month" });
  assert.equal(early.status, 409, JSON.stringify(await early.clone().json()));

  for (const biz of [bizA, bizB]) await prisma.exhibitorBusiness.update({ where: { id: biz.id }, data: { directoryListed: true, kycWorkflowStatus: "verified" } });
  const dir = async () => ((await (await fetch(`${baseUrl}/api/public/exhibitor-directory?q=Featx&limit=24`)).json()) as { businesses: Array<{ id: string; featured: boolean }> }).businesses;
  assert.deepEqual((await dir()).map((x) => x.id), [bizA.id, bizB.id], "alphabetical before anyone pays");

  assert.equal((await buy(b.token, { packId: "forever" })).status, 400);
  assert.equal((await buy(a.token, { businessId: bizB.id, packId: "month" })).status, 404, "another exhibitor cannot buy for this business");
  const started = await buy(b.token, { packId: "month", amount: 1 });
  assert.equal(started.status, 201, JSON.stringify(await started.clone().json()));
  const first = (await started.json()) as { listingId: string; payment: { id: string; amount: string } };
  paymentIds.push(first.payment.id);
  assert.equal(Number(first.payment.amount), 999);
  assert.deepEqual((await dir()).map((x) => x.id), [bizA.id, bizB.id], "not featured before it is paid");

  const done = await api(`/api/payments/${first.payment.id}/mock-complete`, b.token, { method: "POST", ...json({ outcome: "success" }) });
  assert.equal(done.status, 200);
  const live = await prisma.featuredListing.findUniqueOrThrow({ where: { id: first.listingId } });
  assert.equal(live.status, "ACTIVE");
  assert.equal(live.organizerId, null);
  assert.equal(live.exhibitorBusinessId, bizB.id);
  const featured = await dir();
  assert.deepEqual(featured.map((x) => x.id), [bizB.id, bizA.id], "the featured exhibitor is first, nobody is listed twice");
  assert.equal(featured[0].featured, true);
  assert.equal(featured[1].featured, false);
  const detail = (await (await fetch(`${baseUrl}/api/public/exhibitor-directory/${bizB.id}`)).json()) as { business: { featured: boolean } };
  assert.equal(detail.business.featured, true);

  assert.equal((await buy(b.token, { packId: "quarter" })).status, 409, "already featured");
  const mine = (await (await api("/api/exhibitor/featured", b.token)).json()) as { listings: Array<{ id: string }> };
  assert.ok(mine.listings.some((l) => l.id === first.listingId));
  assert.equal(((await (await api("/api/exhibitor/featured", a.token)).json()) as { listings: unknown[] }).listings.length, 0, "other exhibitors do not see it");
  const adminList = (await (await api("/api/platform/featured-listings", admin)).json()) as { listings: Array<{ id: string; kind: string; organizerName: string | null }> };
  const row = adminList.listings.find((l) => l.id === first.listingId);
  assert.equal(row?.kind, "exhibitor");
  assert.equal(row?.organizerName, `ZZZ Featx ${ts}`);

  // The admin returns the money; the spot stops.
  const refunded = await api(`/api/platform/featured-listings/${first.listingId}/refund`, admin, { method: "POST", ...json({ reason: "ADMINISTRATIVE", reasonNote: "Requested by exhibitor", idempotencyKey: `featx-refund-${ts}` }) });
  assert.equal(refunded.status, 201, JSON.stringify(await refunded.clone().json()));
  const refundRow = await prisma.refund.findFirstOrThrow({ where: { paymentId: first.payment.id } });
  if (refundRow.status !== "SUCCEEDED") {
    assert.equal((await api(`/api/platform/featured-listings/${first.listingId}/refunds/${refundRow.id}/mock-complete`, admin, { method: "POST", ...json({ outcome: "success" }) })).status, 200);
  }
  assert.equal((await prisma.featuredListing.findUniqueOrThrow({ where: { id: first.listingId } })).status, "REFUNDED");
  assert.deepEqual((await dir()).map((x) => x.id), [bizA.id, bizB.id]);

  // Hidden or suspended businesses are not featured even with a paid listing.
  await prisma.featuredListing.create({ data: { exhibitorBusinessId: bizB.id, days: 30, amount: 999, status: "ACTIVE", startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) } });
  assert.equal((await dir())[0].id, bizB.id);
  await prisma.exhibitorBusiness.update({ where: { id: bizB.id }, data: { suspended: true } });
  assert.ok(!(await dir()).some((x) => x.id === bizB.id));
});
