import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";
import { FEATURED_EXHIBITOR_PACKS, FEATURED_PACKS, featuredExhibitorPack, featuredPack, featuredTurn } from "../src/lib/featuredPacks";
import { MockPaymentProvider, getPaymentProvider } from "../src/lib/payments";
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

test("more featured than places: they take turns and everyone gets the same share", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  assert.deepEqual(featuredTurn(["a", "b"], 6), ["a", "b"]);
  assert.deepEqual(featuredTurn(ids, 0), []);
  const shown = new Map<string, number>();
  for (let hour = 0; hour < 8; hour++) {
    const turn = featuredTurn(ids, 6, new Date(hour * 3_600_000));
    assert.equal(new Set(turn).size, 6, "nobody twice in one turn");
    for (const id of turn) shown.set(id, (shown.get(id) ?? 0) + 1);
  }
  assert.deepEqual(ids.map((id) => shown.get(id)), Array(8).fill(6));
});

test("a payment that cannot start a run is refunded in full, and a refused refund gives the run back", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "feat-late", ts + 20);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  type Started = { listingId: string; payment: { id: string } };
  const buy = async (packId: string) => {
    const res = await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId, packId }) });
    assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
    const body = (await res.json()) as Started;
    paymentIds.push(body.payment.id);
    return body;
  };
  const pay = async (id: string) => assert.equal((await api(`/api/payments/${id}/mock-complete`, owner.token, { method: "POST", ...json({ outcome: "success" }) })).status, 200);
  const listing = (id: string) => prisma.featuredListing.findUniqueOrThrow({ where: { id } });
  const isFeatured = async () => (await publicList()).find((e) => e.id === eventId)?.featured ?? false;

  // Two checkouts open for one event (the first replaced by the second), and both get paid at the same moment.
  const one = await buy("week");
  const two = await buy("month");
  await Promise.all([pay(one.payment.id), pay(two.payment.id)]);
  const rows = [await listing(one.listingId), await listing(two.listingId)];
  assert.equal(rows.filter((r) => r.status === "ACTIVE").length, 1, "only one run starts");
  const loser = rows.find((r) => r.status !== "ACTIVE")!;
  const winner = rows.find((r) => r.status === "ACTIVE")!;
  assert.ok(loser.paidAt, "the second payment is on record");
  assert.equal(loser.startsAt, null);
  const autoRefunds = await prisma.refund.findMany({ where: { paymentId: loser.paymentId! } });
  assert.equal(autoRefunds.length, 1);
  assert.equal(Number(autoRefunds[0].amount), Number(loser.amount), "refunded in full");
  assert.equal(await prisma.refund.count({ where: { paymentId: winner.paymentId! } }), 0);
  assert.equal(await isFeatured(), true);

  // A cancel tap that lands after the payment does not undo a paid run.
  assert.equal((await api(`/api/organizer/featured/${winner.id}`, owner.token, { method: "DELETE" })).status, 409);

  // The admin screen: what is on the site, what was paid but never started, and what can be refunded.
  type Row = { id: string; showing: boolean; refundInProgress: boolean; lastRefundFailed: boolean; canRefund: boolean };
  const adminRow = async (id: string, status = "all") => {
    const res = await api(`/api/platform/featured-listings?kind=event&status=${status}`, admin);
    assert.equal(res.status, 200);
    return ((await res.json()) as { listings: Row[] }).listings.find((l) => l.id === id);
  };
  const flags = (r?: Row) => r && [r.showing, r.refundInProgress, r.lastRefundFailed, r.canRefund];
  assert.deepEqual(flags(await adminRow(winner.id, "active")), [true, false, false, true]);
  assert.deepEqual(flags(await adminRow(loser.id, "not_started")), [false, true, false, false]);
  assert.equal(await adminRow(winner.id, "not_started"), undefined);
  assert.equal((await api("/api/platform/featured-listings?status=nonsense", admin)).status, 400);

  // An admin refund hides the listing at once. The gateway refuses it: the money stays with us, so the run comes back.
  const refund = (n: number) => api(`/api/platform/featured-listings/${winner.id}/refund`, admin, { method: "POST", ...json({ reason: "ADMINISTRATIVE", reasonNote: "Test refund", idempotencyKey: `feat-late-${ts}-${n}` }) });
  assert.equal((await refund(1)).status, 201);
  const pending = await prisma.refund.findFirstOrThrow({ where: { paymentId: winner.paymentId! } });
  assert.equal(pending.status, "PROCESSING");
  assert.equal(await isFeatured(), false, "hidden while the refund is on the way");
  assert.equal((await api(`/api/platform/featured-listings/${winner.id}/refunds/${pending.id}/mock-complete`, admin, { method: "POST", ...json({ outcome: "failure" }) })).status, 200);
  assert.equal(await isFeatured(), true, "back after the refund failed");
  assert.deepEqual(flags(await adminRow(winner.id)), [true, false, true, true], "the admin sees the failure and can try again");
  assert.equal((await listing(winner.id)).endsAt?.getTime(), winner.endsAt?.getTime(), "no days lost");
  assert.equal((await refund(2)).status, 201);
  const second = await prisma.refund.findFirstOrThrow({ where: { paymentId: winner.paymentId!, status: "PROCESSING" } });
  assert.equal((await api(`/api/platform/featured-listings/${winner.id}/refunds/${second.id}/mock-complete`, admin, { method: "POST", ...json({ outcome: "success" }) })).status, 200);
  assert.equal((await listing(winner.id)).status, "REFUNDED");

  // The event is unpublished while the organizer is on the payment page.
  const three = await buy("week");
  await prisma.event.update({ where: { id: eventId }, data: { status: "DRAFT" } });
  await pay(three.payment.id);
  assert.equal((await listing(three.listingId)).startsAt, null, "not started for a hidden event");
  assert.equal(await prisma.refund.count({ where: { paymentId: three.payment.id } }), 1);
});

test("the payment webhook also refunds a Featured payment that cannot start, once", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "feat-hook", ts + 30);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const started = (await (await api("/api/organizer/featured", owner.token, { method: "POST", ...json({ eventId, packId: "week" }) })).json()) as { listingId: string; payment: { id: string; amount: string; providerOrderId: string } };
  paymentIds.push(started.payment.id);
  await prisma.event.update({ where: { id: eventId }, data: { status: "DRAFT" } });
  const provider = getPaymentProvider() as MockPaymentProvider;
  const send = (n: number) => {
    const raw = JSON.stringify({ eventId: `feat-hook-${ts}-${n}`, eventType: "payment.captured", providerOrderId: started.payment.providerOrderId, providerPaymentId: `mock_pay_${started.payment.id}`, amount: Number(started.payment.amount), currency: "INR", outcome: "paid" });
    return fetch(`${baseUrl}/api/webhooks/payments/mock`, { method: "POST", headers: { "Content-Type": "application/json", "x-mock-signature": provider.sign(raw) }, body: raw });
  };
  assert.equal((await send(1)).status, 200);
  assert.equal((await send(2)).status, 200, "a second delivery is harmless");
  const row = await prisma.featuredListing.findUniqueOrThrow({ where: { id: started.listingId } });
  assert.equal(row.startsAt, null);
  assert.equal(await prisma.refund.count({ where: { paymentId: started.payment.id } }), 1);
});
