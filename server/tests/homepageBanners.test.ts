import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";
import { MAX_BANNER_DAYS, MAX_OPEN_REQUESTS_PER_ORGANIZER, bannerWindow, dayBoundary, eventCanBePromoted } from "../src/lib/homepageBanners";
import {
  MIN_LEAD_DAYS,
  PAYMENT_WINDOW_HOURS,
  audiencesOverlap,
  expireUnpaidBanners,
  findClash,
  hasTimeToPay,
  inclusiveDays,
  leadTimeError,
  normalizeCity,
  paymentDeadline,
  quoteBanner,
  windowsOverlap,
} from "../src/lib/bannerSlots";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
/** Payments these tests opened, removed again at the end together with their refunds. */
const paymentIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  // Positions are held by earlier banners, so start from an empty slider (this is the isolated test database).
  await prisma.homepageBanner.deleteMany({});
});

after(async () => {
  await prisma.homepageBanner.deleteMany({ where: { organizerId: { in: organizerIds } } });
  await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

function api(path: string, token: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
}

const json = (body: unknown) => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function request(token: string, fields: Record<string, string>, image: Buffer | null = PNG) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (image) form.set("image", new Blob([new Uint8Array(image)], { type: "image/png" }), "banner.png");
  return api("/api/organizer/promotions", token, { method: "POST", body: form });
}

const review = (admin: string, id: string, body: unknown) => api(`/api/platform/homepage-banners/${id}`, admin, { method: "PATCH", ...json(body) });

async function publishedEventFor(exhibitionId: string) {
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId);
  const end = new Date(Date.now() + 20 * 86_400_000);
  await prisma.event.update({ where: { id: exhibition.eventId! }, data: { status: "PUBLISHED", visibility: "public", archivedAt: null, endDate: end } });
  return exhibition.eventId!;
}

type PublicBanner = { eventId: string; imageUrl: string; alt: string; sponsored: boolean };
const publicBanners = async (city?: string) =>
  ((await (await fetch(`${baseUrl}/api/public/home/banners${city ? `?city=${encodeURIComponent(city)}` : ""}`)).json()) as { banners: PublicBanner[] }).banners;

/** Puts a banner's first day in the past so it counts as running, without waiting. */
const startNow = (id: string) => prisma.homepageBanner.update({ where: { id }, data: { startsAt: new Date(Date.now() - 3_600_000) } });

test("banner rules", () => {
  assert.equal(dayBoundary("2026-06-30", "start")?.toISOString(), "2026-06-30T00:00:00.000Z");
  assert.equal(dayBoundary("2026-06-30", "end")?.toISOString(), "2026-06-30T23:59:59.999Z");
  assert.equal(dayBoundary("2026-02-31", "start"), null, "no rollover");
  assert.equal(dayBoundary("30-06-2026", "start"), null);
  assert.equal(dayBoundary("", "end"), null);

  const now = new Date("2026-06-10T08:00:00Z");
  assert.ok(!("error" in bannerWindow({ startsOn: "2026-06-10", endsOn: "2026-06-20", now })), "today is allowed");
  assert.match((bannerWindow({ startsOn: "2026-06-09", endsOn: "2026-06-20", now }) as { error: string }).error, /past/);
  assert.match((bannerWindow({ startsOn: "2026-06-12", endsOn: "2026-06-11", now }) as { error: string }).error, /on or after/);
  const tooLong = new Date(now.getTime() + (MAX_BANNER_DAYS + 5) * 86_400_000).toISOString().slice(0, 10);
  assert.match((bannerWindow({ startsOn: "2026-06-10", endsOn: tooLong, now }) as { error: string }).error, /at most/);
  assert.match((bannerWindow({ startsOn: "2026-06-10", endsOn: "2026-06-30", now, eventEndsAt: new Date("2026-06-15T00:00:00Z") }) as { error: string }).error, /past the day the event ends/);
  assert.match((bannerWindow({ startsOn: "2026-06-20", endsOn: "2026-06-25", now, eventEndsAt: new Date("2026-06-15T00:00:00Z") }) as { error: string }).error, /after the event/);
  assert.ok(!("error" in bannerWindow({ startsOn: "2026-06-10", endsOn: "2026-06-16", now, eventEndsAt: new Date("2026-06-16T00:00:00Z") })), "may run through the event's last day");

  const ok = { status: "PUBLISHED", visibility: "public", archivedAt: null, endDate: new Date("2026-07-01") };
  assert.equal(eventCanBePromoted(ok, now), true);
  assert.equal(eventCanBePromoted({ ...ok, status: "DRAFT" }, now), false);
  assert.equal(eventCanBePromoted({ ...ok, visibility: "private" }, now), false);
  assert.equal(eventCanBePromoted({ ...ok, archivedAt: new Date() }, now), false);
  assert.equal(eventCanBePromoted({ ...ok, endDate: new Date("2026-06-01") }, now), false);
  assert.equal(eventCanBePromoted({ ...ok, endDate: null }, now), true);
});

test("slot rules: audiences, overlap, price, lead time, payment window", () => {
  assert.equal(normalizeCity("  Ahmedabad  "), "Ahmedabad");
  assert.equal(normalizeCity(""), null);
  assert.equal(normalizeCity("All India"), null);
  assert.equal(normalizeCity(undefined), null);

  assert.equal(audiencesOverlap(null, null), true);
  assert.equal(audiencesOverlap(null, "Surat"), true, "all-India overlaps a city");
  assert.equal(audiencesOverlap("Surat", "surat"), true, "same city, any case");
  assert.equal(audiencesOverlap("Surat", "Pune"), false);

  const d = (s: string, e: string) => ({ startsAt: new Date(`${s}T00:00:00Z`), endsAt: new Date(`${e}T23:59:59.999Z`) });
  assert.equal(windowsOverlap(d("2026-07-01", "2026-07-10"), d("2026-07-10", "2026-07-12")), true, "sharing the 10th is a clash");
  assert.equal(windowsOverlap(d("2026-07-01", "2026-07-09"), d("2026-07-10", "2026-07-12")), false);

  assert.equal(inclusiveDays(d("2026-07-01", "2026-07-01").startsAt, d("2026-07-01", "2026-07-01").endsAt), 1);
  assert.equal(inclusiveDays(d("2026-07-01", "2026-07-10").startsAt, d("2026-07-01", "2026-07-10").endsAt), 10);

  const rate = { slot: 2, perDayAllIndia: 2500, perDayCity: 1200 };
  const run = d("2026-07-01", "2026-07-04");
  assert.deepEqual(quoteBanner(rate, null, run.startsAt, run.endsAt), { slot: 2, targetCity: null, days: 4, ratePerDay: 2500, amount: 10000 });
  assert.equal(quoteBanner(rate, "Surat", run.startsAt, run.endsAt).amount, 4800);

  const now = new Date("2026-07-01T10:00:00Z");
  assert.ok(leadTimeError(new Date("2026-07-03T00:00:00Z"), now), "two days is too soon");
  assert.equal(leadTimeError(new Date(`2026-07-0${1 + MIN_LEAD_DAYS}T00:00:00Z`), now), null);

  const approvedAt = new Date("2026-07-01T10:00:00Z");
  assert.equal(paymentDeadline(approvedAt, new Date("2026-07-10T00:00:00Z")).toISOString(), new Date(approvedAt.getTime() + PAYMENT_WINDOW_HOURS * 3_600_000).toISOString());
  assert.equal(paymentDeadline(approvedAt, new Date("2026-07-02T00:00:00Z")).toISOString(), "2026-07-02T00:00:00.000Z", "never after it would start");
  assert.equal(hasTimeToPay(approvedAt, new Date("2026-07-01T12:00:00Z")), false);
  assert.equal(hasTimeToPay(approvedAt, new Date("2026-07-02T00:00:00Z")), true);

  const held = [{ id: "a", slot: 2, targetCity: "Surat", ...d("2026-07-02", "2026-07-06") }];
  assert.equal(findClash({ slot: 2, targetCity: null, ...run }, held)?.id, "a", "all-India wants the position a city banner holds");
  assert.equal(findClash({ slot: 2, targetCity: "Pune", ...run }, held), null, "a different city is free");
  assert.equal(findClash({ slot: 3, targetCity: "Surat", ...run }, held), null, "a different position is free");
  assert.equal(findClash({ slot: 2, targetCity: "Surat", ...run, excludeId: "a" }, held), null, "a banner never clashes with itself");
});

test("banners: request, review (fee waived), go live, and leave the homepage when the event goes private", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "banner-owner", ts);
  const outsider = await bootstrapOrganizer(baseUrl, "banner-outsider", ts + 1);
  organizerIds.push(owner.organizerId, outsider.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  // Eligible events, and request validation.
  const eligible = (await (await api("/api/organizer/promotions/eligible-events", owner.token)).json()) as { events: Array<{ id: string }> };
  assert.ok(eligible.events.some((e) => e.id === eventId));
  const base = { eventId, startsOn: iso(4), endsOn: iso(9), slot: "1" };
  assert.equal((await request(owner.token, base, null)).status, 400, "an image is required");
  assert.equal((await request(owner.token, { ...base, eventId: "nope" })).status, 404);
  assert.equal((await request(outsider.token, base)).status, 404, "another organizer's event");
  assert.equal((await request(owner.token, { ...base, startsOn: iso(-3) })).status, 400, "starts in the past");
  assert.equal((await request(owner.token, { ...base, startsOn: iso(0), endsOn: iso(5) })).status, 400, "too soon to review and pay");
  assert.equal((await request(owner.token, { ...base, endsOn: iso(40) })).status, 400, "runs past the event");
  assert.equal((await request(owner.token, { ...base, slot: "" })).status, 400, "a position is required");
  assert.equal((await request(owner.token, { ...base, slot: "9" })).status, 400, "positions go from 1 to 5");
  assert.equal((await request(owner.token, base, Buffer.from("not an image"))).status, 400, "a non-image is refused");
  assert.equal(await prisma.homepageBanner.count({ where: { organizerId: owner.organizerId } }), 0, "refused requests leave nothing behind");

  const created = await request(owner.token, { ...base, note: "Launch week" });
  assert.equal(created.status, 201, JSON.stringify(await created.clone().json()));
  const banner = ((await created.json()) as { banner: { id: string; status: string; altText: string; slot: number; amount: number; days: number } }).banner;
  assert.equal(banner.status, "PENDING");
  assert.equal(banner.slot, 1);
  assert.equal(banner.days, 6);
  assert.ok(banner.amount > 0, "the price comes from the rate card");

  // Pending banners are not on the homepage.
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));

  // Only a platform admin can review.
  assert.equal((await review(owner.token, banner.id, { status: "APPROVED" })).status, 403);
  const queue = (await (await api("/api/platform/homepage-banners?status=PENDING", admin)).json()) as { banners: Array<{ id: string }>; pending: number };
  assert.ok(queue.banners.some((b) => b.id === banner.id));

  // Waiving the fee needs a reason; then it is approved at once.
  assert.equal((await review(admin, banner.id, { status: "APPROVED", complimentary: true })).status, 400, "a waiver needs a note");
  const approve = await review(admin, banner.id, { status: "APPROVED", complimentary: true, reviewNote: "Partner event" });
  assert.equal(approve.status, 200, JSON.stringify(await approve.clone().json()));
  assert.equal(((await approve.json()) as { banner: { status: string; complimentary: boolean } }).banner.status, "APPROVED");
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId), "it starts in four days, so it is not showing yet");

  // It holds its position: another request for the same position and days is refused.
  const clash = await request(outsider.token, { ...base, eventId: await publishedEventFor(outsider.firstExhibitionId) });
  assert.equal(clash.status, 409);
  assert.match(((await clash.json()) as { error: string }).error, /already booked/);

  await startNow(banner.id);
  const live = (await publicBanners()).find((b) => b.eventId === eventId);
  assert.ok(live, "an approved banner inside its window is on the homepage");
  assert.ok(live!.imageUrl);
  assert.ok(live!.alt);
  assert.equal(live!.sponsored, false, "a fee-waived banner is not labelled as sponsored");

  // The organizer sees the outcome.
  const mine = (await (await api("/api/organizer/promotions", owner.token)).json()) as { banners: Array<{ id: string; status: string }> };
  assert.equal(mine.banners.find((b) => b.id === banner.id)?.status, "APPROVED");
  assert.equal(((await (await api("/api/organizer/promotions", outsider.token)).json()) as { banners: unknown[] }).banners.length, 0);

  // A private event drops out of the slider without anyone touching the banner.
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "private" } });
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "public" } });
  assert.ok((await publicBanners()).some((b) => b.eventId === eventId));

  // Pause hides it; an expired window hides it.
  assert.equal((await review(admin, banner.id, { status: "PAUSED" })).status, 200);
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));
  await prisma.homepageBanner.update({ where: { id: banner.id }, data: { status: "APPROVED", startsAt: new Date(Date.now() - 5 * 86_400_000), endsAt: new Date(Date.now() - 86_400_000) } });
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));

  // Withdrawing is the organizer's call and cannot be undone by approval.
  assert.equal((await api(`/api/organizer/promotions/${banner.id}`, outsider.token, { method: "DELETE" })).status, 404);
  assert.equal((await api(`/api/organizer/promotions/${banner.id}`, owner.token, { method: "DELETE" })).status, 204);
  assert.equal((await prisma.homepageBanner.findUniqueOrThrow({ where: { id: banner.id } })).status, "WITHDRAWN");
  assert.equal((await review(admin, banner.id, { status: "APPROVED" })).status, 409);
});

test("paid banners: price, availability, pay, go live for one city, refund", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "banner-paid", ts + 30);
  const rival = await bootstrapOrganizer(baseUrl, "banner-rival", ts + 31);
  organizerIds.push(owner.organizerId, rival.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const rivalEventId = await publishedEventFor(rival.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  // The rate card and what a run would cost.
  const card = (await (await api(`/api/organizer/promotions/rates?startsOn=${iso(5)}&endsOn=${iso(8)}&city=Ahmedabad`, owner.token)).json()) as {
    rates: Array<{ slot: number; perDayAllIndia: number; perDayCity: number }>;
    slots: Array<{ slot: number; amount: number; days: number; available: boolean }>;
  };
  assert.equal(card.rates.length, 5);
  assert.equal(card.slots.length, 5);
  assert.ok(card.slots.every((s) => s.available && s.days === 4));
  const slot2 = card.rates.find((r) => r.slot === 2)!;
  assert.equal(card.slots.find((s) => s.slot === 2)!.amount, slot2.perDayCity * 4, "a city banner is priced at the city rate");

  const fields = { eventId, startsOn: iso(5), endsOn: iso(8), slot: "2", city: "Ahmedabad" };
  const created = await request(owner.token, fields);
  assert.equal(created.status, 201, JSON.stringify(await created.clone().json()));
  const banner = ((await created.json()) as { banner: { id: string; amount: number; targetCity: string } }).banner;
  assert.equal(banner.amount, slot2.perDayCity * 4);
  assert.equal(banner.targetCity, "Ahmedabad");

  // A rival can ask for the same position while it is only a request; the admin decides.
  const rivalCreated = await request(rival.token, { ...fields, eventId: rivalEventId });
  assert.equal(rivalCreated.status, 201);
  const rivalId = ((await rivalCreated.json()) as { banner: { id: string } }).banner.id;

  // Approving a paid banner waits for payment and holds the position.
  const approved = await review(admin, banner.id, { status: "APPROVED" });
  assert.equal(approved.status, 200, JSON.stringify(await approved.clone().json()));
  const awaiting = ((await approved.json()) as { banner: { status: string; payBy: string } }).banner;
  assert.equal(awaiting.status, "AWAITING_PAYMENT");
  assert.ok(new Date(awaiting.payBy).getTime() > Date.now());
  assert.ok(!(await publicBanners("Ahmedabad")).some((b) => b.eventId === eventId), "nothing shows before it is paid");
  const rivalApprove = await review(admin, rivalId, { status: "APPROVED" });
  assert.equal(rivalApprove.status, 409, "the position is held for the first banner");

  // Availability now shows the position as taken for that city and for all of India, but free for another city.
  const taken = async (city: string) =>
    ((await (await api(`/api/organizer/promotions/rates?startsOn=${iso(5)}&endsOn=${iso(8)}${city ? `&city=${city}` : ""}`, rival.token)).json()) as { slots: Array<{ slot: number; available: boolean }> }).slots.find((s) => s.slot === 2)!.available;
  assert.equal(await taken("Ahmedabad"), false);
  assert.equal(await taken(""), false);
  assert.equal(await taken("Surat"), true);

  // Only the organizer's own people can pay, and a failed attempt can be retried.
  assert.equal((await api(`/api/organizer/promotions/${banner.id}/pay`, rival.token, { method: "POST" })).status, 404, "someone else's banner");
  assert.equal((await api(`/api/payments/${"00000000-0000-4000-8000-000000000000"}`, rival.token)).status, 404);
  const pay1 = await api(`/api/organizer/promotions/${banner.id}/pay`, owner.token, { method: "POST" });
  assert.equal(pay1.status, 201, JSON.stringify(await pay1.clone().json()));
  const first = (await pay1.json()) as { payment: { id: string; amount: string }; order: { providerOrderId: string } };
  paymentIds.push(first.payment.id);
  assert.equal(Number(first.payment.amount), banner.amount, "the amount is the one quoted, not anything the browser sent");
  const resumed = (await (await api(`/api/organizer/promotions/${banner.id}/pay`, owner.token, { method: "POST" })).json()) as { payment: { id: string } };
  assert.equal(resumed.payment.id, first.payment.id, "paying again resumes the open attempt");

  const complete = (paymentId: string, outcome: "success" | "failure") => api(`/api/payments/${paymentId}/mock-complete`, owner.token, { method: "POST", ...json({ outcome }) });
  assert.equal((await complete(first.payment.id, "failure")).status, 200);
  assert.equal((await prisma.homepageBanner.findUniqueOrThrow({ where: { id: banner.id } })).status, "AWAITING_PAYMENT", "a failed payment leaves it waiting");
  const pay2 = (await (await api(`/api/organizer/promotions/${banner.id}/pay`, owner.token, { method: "POST" })).json()) as { payment: { id: string } };
  assert.notEqual(pay2.payment.id, first.payment.id, "a failed attempt is replaced by a new one");
  paymentIds.push(pay2.payment.id);
  assert.equal((await complete(pay2.payment.id, "success")).status, 200);
  const paid = await prisma.homepageBanner.findUniqueOrThrow({ where: { id: banner.id } });
  assert.equal(paid.status, "APPROVED");
  assert.ok(paid.paidAt);

  // It runs for visitors of that city only, and is labelled as sponsored.
  await startNow(banner.id);
  const inCity = (await publicBanners("Ahmedabad")).find((b) => b.eventId === eventId);
  assert.ok(inCity, "visible to the city it was bought for");
  assert.equal(inCity!.sponsored, true);
  assert.ok(!(await publicBanners("Surat")).some((b) => b.eventId === eventId), "not shown to another city");
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId), "not shown to visitors who picked no city");

  // Once it has started, the admin can still return the money; the banner stops.
  const refundKey = `test-refund-${ts}-1`;
  const refunded = await api(`/api/platform/homepage-banners/${banner.id}/refund`, admin, { method: "POST", ...json({ reason: "ADMINISTRATIVE", reasonNote: "Picture breached the rules", idempotencyKey: refundKey }) });
  assert.equal(refunded.status, 201, JSON.stringify(await refunded.clone().json()));
  assert.ok(!(await publicBanners("Ahmedabad")).some((b) => b.eventId === eventId), "it stops showing as soon as the refund is asked for");
  const refundRow = await prisma.refund.findFirstOrThrow({ where: { paymentId: pay2.payment.id } });
  if (refundRow.status !== "SUCCEEDED") {
    const done = await api(`/api/platform/homepage-banners/${banner.id}/refunds/${refundRow.id}/mock-complete`, admin, { method: "POST", ...json({ outcome: "success" }) });
    assert.equal(done.status, 200, JSON.stringify(await done.clone().json()));
  }
  const afterRefund = await prisma.homepageBanner.findUniqueOrThrow({ where: { id: banner.id } });
  assert.equal(afterRefund.status, "REFUNDED");
  assert.ok(afterRefund.refundedAt);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: pay2.payment.id } })).status, "refunded");
  assert.equal((await api(`/api/platform/homepage-banners/${banner.id}/refund`, admin, { method: "POST", ...json({ reason: "OTHER", reasonNote: "again", idempotencyKey: `${refundKey}-again` }) })).status, 409, "no second refund");

  // The position is free again, so the rival's request can now be approved.
  assert.equal((await review(admin, rivalId, { status: "APPROVED" })).status, 200);

  // Withdrawing a paid banner before it starts returns the money in full, automatically.
  const early = await request(owner.token, { eventId, startsOn: iso(6), endsOn: iso(7), slot: "3" });
  assert.equal(early.status, 201, JSON.stringify(await early.clone().json()));
  const earlyId = ((await early.json()) as { banner: { id: string } }).banner.id;
  assert.equal((await review(admin, earlyId, { status: "APPROVED" })).status, 200);
  const earlyPay = (await (await api(`/api/organizer/promotions/${earlyId}/pay`, owner.token, { method: "POST" })).json()) as { payment: { id: string } };
  paymentIds.push(earlyPay.payment.id);
  assert.equal((await complete(earlyPay.payment.id, "success")).status, 200);
  const withdrawn = await api(`/api/organizer/promotions/${earlyId}`, owner.token, { method: "DELETE" });
  assert.equal(withdrawn.status, 200);
  assert.equal(((await withdrawn.json()) as { refund: string }).refund, "requested");
  const earlyRefund = await prisma.refund.findFirstOrThrow({ where: { paymentId: earlyPay.payment.id } });
  assert.equal(Number(earlyRefund.amount), Number((await prisma.payment.findUniqueOrThrow({ where: { id: earlyPay.payment.id } })).amount), "the whole fee");
  if (earlyRefund.status !== "SUCCEEDED") {
    assert.equal((await api(`/api/platform/homepage-banners/${earlyId}/refunds/${earlyRefund.id}/mock-complete`, admin, { method: "POST", ...json({ outcome: "success" }) })).status, 200);
  }
  assert.equal((await prisma.homepageBanner.findUniqueOrThrow({ where: { id: earlyId } })).status, "REFUNDED");
});

test("paid banners: an unpaid approval expires and frees the position; rates are the admin's to set", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "banner-expiry", ts + 40);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  const created = await request(owner.token, { eventId, startsOn: iso(7), endsOn: iso(9), slot: "4" });
  assert.equal(created.status, 201, JSON.stringify(await created.clone().json()));
  const id = ((await created.json()) as { banner: { id: string } }).banner.id;
  assert.equal((await review(admin, id, { status: "APPROVED" })).status, 200);

  await prisma.homepageBanner.update({ where: { id }, data: { payBy: new Date(Date.now() - 60_000) } });
  assert.equal(await expireUnpaidBanners(), 1);
  assert.equal((await prisma.homepageBanner.findUniqueOrThrow({ where: { id } })).status, "EXPIRED");
  const late = await api(`/api/organizer/promotions/${id}/pay`, owner.token, { method: "POST" });
  assert.equal(late.status, 409, "the time to pay has passed");

  // Too little time before the start to pay: the admin is told.
  const soon = await request(owner.token, { eventId, startsOn: iso(MIN_LEAD_DAYS), endsOn: iso(MIN_LEAD_DAYS + 1), slot: "5" });
  assert.equal(soon.status, 201, JSON.stringify(await soon.clone().json()));
  const soonId = ((await soon.json()) as { banner: { id: string } }).banner.id;
  await prisma.homepageBanner.update({ where: { id: soonId }, data: { startsAt: new Date(Date.now() + 3_600_000) } });
  const tooLate = await review(admin, soonId, { status: "APPROVED" });
  assert.equal(tooLate.status, 409);
  assert.match(((await tooLate.json()) as { error: string }).error, /too little time/);

  // The rate card: admin only, validated, and it never changes a price already quoted.
  const rates = (await (await api("/api/platform/homepage-banners/rates", admin)).json()) as { rates: Array<{ slot: number; perDayAllIndia: number; perDayCity: number }> };
  assert.equal(rates.rates.length, 5);
  assert.equal((await api("/api/platform/homepage-banners/rates", owner.token)).status, 403);
  const original = rates.rates.find((r) => r.slot === 4)!;
  const put = (body: unknown, token = admin) => api("/api/platform/homepage-banners/rates", token, { method: "PUT", ...json(body) });
  assert.equal((await put({ rates: [{ slot: 4, perDayAllIndia: -1, perDayCity: 10 }] })).status, 400);
  assert.equal((await put({ rates: [{ slot: 9, perDayAllIndia: 1, perDayCity: 1 }] })).status, 400);
  assert.equal((await put({ rates: [{ slot: 4, perDayAllIndia: 1, perDayCity: 1 }] }, owner.token)).status, 403);
  const quoted = await request(owner.token, { eventId, startsOn: iso(10), endsOn: iso(11), slot: "4" });
  const quotedBanner = ((await quoted.json()) as { banner: { id: string; amount: number } }).banner;
  assert.equal(quotedBanner.amount, original.perDayAllIndia * 2);
  try {
    assert.equal((await put({ rates: [{ slot: 4, perDayAllIndia: original.perDayAllIndia + 500, perDayCity: original.perDayCity }] })).status, 200);
    assert.equal(Number((await prisma.homepageBanner.findUniqueOrThrow({ where: { id: quotedBanner.id } })).amount), quotedBanner.amount, "the quoted price stays");
    const next = (await (await request(owner.token, { eventId, startsOn: iso(14), endsOn: iso(15), slot: "4" })).json()) as { banner: { amount: number } };
    assert.equal(next.banner.amount, (original.perDayAllIndia + 500) * 2, "a new request uses the new price");
  } finally {
    await put({ rates: [original] });
  }
});

test("banners: request limit per organizer, and legacy banners keep the live cap", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "banner-limits", ts + 10);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  const ids: string[] = [];
  for (let i = 0; i < MAX_OPEN_REQUESTS_PER_ORGANIZER; i += 1) {
    const res = await request(owner.token, { eventId, startsOn: iso(4), endsOn: iso(5 + i), slot: "1" });
    assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
    ids.push(((await res.json()) as { banner: { id: string } }).banner.id);
  }
  const over = await request(owner.token, { eventId, startsOn: iso(4), endsOn: iso(5), slot: "1" });
  assert.equal(over.status, 409);
  assert.match(((await over.json()) as { error: string }).error, /at most/);
  assert.equal(await prisma.homepageBanner.count({ where: { organizerId: owner.organizerId } }), MAX_OPEN_REQUESTS_PER_ORGANIZER, "the refused upload left no row");

  // Validation of the review.
  assert.equal((await review(admin, ids[0], {})).status, 400);
  assert.equal((await review(admin, ids[0], { status: "LIVE" })).status, 400);
  assert.equal((await review(admin, ids[0], { startsOn: iso(5), endsOn: iso(2) })).status, 400);
  assert.equal((await review("not-a-token", ids[0], { status: "APPROVED" })).status, 401);
  assert.equal((await review(admin, "missing", { status: "APPROVED" })).status, 404);

  // A banner from before positions existed has none, so the slider still holds at most five of those at once.
  const other = await bootstrapOrganizer(baseUrl, "banner-fill", ts + 11);
  organizerIds.push(other.organizerId);
  const otherEvent = await publishedEventFor(other.firstExhibitionId);
  await prisma.homepageBanner.deleteMany({ where: { status: "APPROVED", startsAt: { lte: new Date() }, endsAt: { gt: new Date() } } });
  for (let i = 0; i < 5; i += 1) {
    await prisma.homepageBanner.create({ data: { organizerId: other.organizerId, eventId: otherEvent, imageUrl: `/uploads/homepage-banners/fill-${i}.png`, status: "APPROVED", startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) } });
  }
  const legacy = await prisma.homepageBanner.create({ data: { organizerId: owner.organizerId, eventId, imageUrl: "/uploads/homepage-banners/legacy.png", status: "PENDING", startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) } });
  const full = await review(admin, legacy.id, { status: "APPROVED" });
  assert.equal(full.status, 409);
  assert.match(((await full.json()) as { error: string }).error, /already live/);
  // Starting it tomorrow is fine.
  const later = await review(admin, legacy.id, { status: "APPROVED", startsOn: iso(1), endsOn: iso(3) });
  assert.equal(later.status, 200, JSON.stringify(await later.clone().json()));
  await prisma.homepageBanner.deleteMany({ where: { organizerId: other.organizerId } });
});

test("homepage spotlight: organizers with live events and public performers only", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "spotlight", ts + 20);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { slug: `spotlight-${ts}`, name: "Spotlight Events Co", publicProfileEnabled: true } });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId, moduleType: "SPEAKERS" } },
    create: { eventId, moduleType: "SPEAKERS", enabled: true },
    update: { enabled: true },
  });
  await prisma.eventParticipant.createMany({
    data: [
      { eventId, participantType: "SPEAKER", name: "Asha Rao", title: "Playback singer", photoUrl: "/uploads/participant-media-public/asha.png", isPublic: true },
      { eventId, participantType: "SPEAKER", name: "Hidden Person", photoUrl: "/uploads/participant-media-public/hidden.png", isPublic: false },
      { eventId, participantType: "SPEAKER", name: "No Photo", isPublic: true },
      { eventId, participantType: "SPONSOR", name: "Big Sponsor", photoUrl: "/uploads/participant-media-public/s.png", isPublic: true },
    ],
  });

  const body = (await (await fetch(`${baseUrl}/api/public/home/spotlight`)).json()) as {
    organizers: Array<{ slug: string; name: string; liveEvents: number }>;
    performers: Array<{ name: string; role: string; eventId: string }>;
  };
  assert.ok(body.organizers.some((o) => o.slug === `spotlight-${ts}` && o.liveEvents >= 1));
  const names = body.performers.map((p) => p.name);
  assert.ok(names.includes("Asha Rao"));
  assert.ok(!names.includes("Hidden Person"), "private participants never appear");
  assert.ok(!names.includes("No Photo"));
  assert.ok(!names.includes("Big Sponsor"), "sponsors are not performers");
  assert.equal(body.performers.find((p) => p.name === "Asha Rao")?.role, "Playback singer");

  // An organizer without a public page is not listed: the link would lead to "not found".
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { publicProfileEnabled: false } });
  const noPage = (await (await fetch(`${baseUrl}/api/public/home/spotlight`)).json()) as { organizers: Array<{ slug: string }> };
  assert.ok(!noPage.organizers.some((o) => o.slug === `spotlight-${ts}`));
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { publicProfileEnabled: true } });

  // A private event takes its organizer and performers off the homepage.
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "private" } });
  const after = (await (await fetch(`${baseUrl}/api/public/home/spotlight`)).json()) as { organizers: Array<{ slug: string }>; performers: Array<{ name: string }> };
  assert.ok(!after.organizers.some((o) => o.slug === `spotlight-${ts}`));
  assert.ok(!after.performers.some((p) => p.name === "Asha Rao"));
});

test("homepage banner clicks are counted for live banners only, once per visitor per half hour, and shown to the organizer", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "banner-clicks", ts + 31);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const live = await prisma.homepageBanner.create({ data: { organizerId: owner.organizerId, eventId, imageUrl: "/uploads/homepage-banners/clicks.png", status: "APPROVED", startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) } });
  const pending = await prisma.homepageBanner.create({ data: { organizerId: owner.organizerId, eventId, imageUrl: "/uploads/homepage-banners/clicks-pending.png", status: "PENDING", startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) } });

  const click = (id: string) => fetch(`${baseUrl}/api/public/home/banners/${id}/click`, { method: "POST" });
  assert.equal((await click(live.id)).status, 204);
  assert.equal((await click(live.id)).status, 204, "a repeat click answers the same");
  assert.equal((await click(pending.id)).status, 204);
  assert.equal((await click("not-a-uuid")).status, 204);

  assert.equal((await prisma.homepageBanner.findUniqueOrThrow({ where: { id: live.id } })).clickCount, 1, "the same visitor counts once per half hour");
  assert.equal((await prisma.homepageBanner.findUniqueOrThrow({ where: { id: pending.id } })).clickCount, 0, "a banner that is not live is not counted");

  const mine = await api("/api/organizer/promotions", owner.token);
  const listed = ((await mine.json()) as { banners: Array<{ id: string; clickCount: number }> }).banners.find((b) => b.id === live.id);
  assert.equal(listed?.clickCount, 1);
});
