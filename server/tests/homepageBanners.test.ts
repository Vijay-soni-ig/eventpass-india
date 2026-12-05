import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";
import { MAX_BANNER_DAYS, MAX_OPEN_REQUESTS_PER_ORGANIZER, bannerWindow, dayBoundary, eventCanBePromoted } from "../src/lib/homepageBanners";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.homepageBanner.deleteMany({ where: { organizerId: { in: organizerIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

function api(path: string, token: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
}

function request(token: string, fields: Record<string, string>, image: Buffer | null = PNG) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (image) form.set("image", new Blob([new Uint8Array(image)], { type: "image/png" }), "banner.png");
  return api("/api/organizer/promotions", token, { method: "POST", body: form });
}

async function publishedEventFor(exhibitionId: string) {
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId);
  const end = new Date(Date.now() + 20 * 86_400_000);
  await prisma.event.update({ where: { id: exhibition.eventId! }, data: { status: "PUBLISHED", visibility: "public", archivedAt: null, endDate: end } });
  return exhibition.eventId!;
}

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

test("banners: request, review, go live, and leave the homepage when the event goes private", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "banner-owner", ts);
  const outsider = await bootstrapOrganizer(baseUrl, "banner-outsider", ts + 1);
  organizerIds.push(owner.organizerId, outsider.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  // Eligible events, and request validation.
  const eligible = (await (await api("/api/organizer/promotions/eligible-events", owner.token)).json()) as { events: Array<{ id: string }> };
  assert.ok(eligible.events.some((e) => e.id === eventId));
  assert.equal((await request(owner.token, { eventId, startsOn: iso(0), endsOn: iso(5) }, null)).status, 400, "an image is required");
  assert.equal((await request(owner.token, { eventId: "nope", startsOn: iso(0), endsOn: iso(5) })).status, 404);
  assert.equal((await request(outsider.token, { eventId, startsOn: iso(0), endsOn: iso(5) })).status, 404, "another organizer's event");
  assert.equal((await request(owner.token, { eventId, startsOn: iso(-3), endsOn: iso(5) })).status, 400, "starts in the past");
  assert.equal((await request(owner.token, { eventId, startsOn: iso(0), endsOn: iso(40) })).status, 400, "runs past the event");
  assert.equal((await request(owner.token, { eventId, startsOn: iso(0), endsOn: iso(5) }, Buffer.from("not an image"))).status, 400, "a non-image is refused");
  assert.equal(await prisma.homepageBanner.count({ where: { organizerId: owner.organizerId } }), 0, "refused requests leave nothing behind");

  const created = await request(owner.token, { eventId, startsOn: iso(0), endsOn: iso(10), note: "Launch week" });
  assert.equal(created.status, 201, JSON.stringify(await created.clone().json()));
  const banner = ((await created.json()) as { banner: { id: string; status: string; altText: string } }).banner;
  assert.equal(banner.status, "PENDING");

  // Pending banners are not on the homepage.
  const publicBanners = async () => ((await (await fetch(`${baseUrl}/api/public/home/banners`)).json()) as { banners: Array<{ eventId: string; imageUrl: string; alt: string }> }).banners;
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));

  // Only a platform admin can review.
  assert.equal((await api(`/api/platform/homepage-banners/${banner.id}`, owner.token, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "APPROVED" }) })).status, 403);
  const queue = (await (await api("/api/platform/homepage-banners?status=PENDING", admin)).json()) as { banners: Array<{ id: string }>; pending: number };
  assert.ok(queue.banners.some((b) => b.id === banner.id));

  const approve = await api(`/api/platform/homepage-banners/${banner.id}`, admin, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "APPROVED", sortOrder: 1, reviewNote: "Looks good" }) });
  assert.equal(approve.status, 200, JSON.stringify(await approve.clone().json()));
  const live = (await publicBanners()).find((b) => b.eventId === eventId);
  assert.ok(live, "an approved banner inside its window is on the homepage");
  assert.ok(live!.imageUrl);
  assert.ok(live!.alt);

  // The organizer sees the outcome.
  const mine = (await (await api("/api/organizer/promotions", owner.token)).json()) as { banners: Array<{ id: string; status: string; reviewNote: string | null }> };
  assert.equal(mine.banners.find((b) => b.id === banner.id)?.status, "APPROVED");
  assert.equal((await (await api("/api/organizer/promotions", outsider.token)).json() as { banners: unknown[] }).banners.length, 0);

  // A private event drops out of the slider without anyone touching the banner.
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "private" } });
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "public" } });
  assert.ok((await publicBanners()).some((b) => b.eventId === eventId));

  // Pause hides it; an expired window hides it.
  assert.equal((await api(`/api/platform/homepage-banners/${banner.id}`, admin, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "PAUSED" }) })).status, 200);
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));
  await prisma.homepageBanner.update({ where: { id: banner.id }, data: { status: "APPROVED", startsAt: new Date(Date.now() - 5 * 86_400_000), endsAt: new Date(Date.now() - 86_400_000) } });
  assert.ok(!(await publicBanners()).some((b) => b.eventId === eventId));

  // Withdrawing is the organizer's call and cannot be undone by approval.
  assert.equal((await api(`/api/organizer/promotions/${banner.id}`, outsider.token, { method: "DELETE" })).status, 404);
  assert.equal((await api(`/api/organizer/promotions/${banner.id}`, owner.token, { method: "DELETE" })).status, 204);
  assert.equal((await prisma.homepageBanner.findUniqueOrThrow({ where: { id: banner.id } })).status, "WITHDRAWN");
  assert.equal((await api(`/api/platform/homepage-banners/${banner.id}`, admin, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "APPROVED" }) })).status, 409);
});

test("banners: request limit per organizer, and admin cannot over-fill the slider", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "banner-limits", ts + 10);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  const ids: string[] = [];
  for (let i = 0; i < MAX_OPEN_REQUESTS_PER_ORGANIZER; i += 1) {
    const res = await request(owner.token, { eventId, startsOn: iso(0), endsOn: iso(3 + i) });
    assert.equal(res.status, 201);
    ids.push(((await res.json()) as { banner: { id: string } }).banner.id);
  }
  const over = await request(owner.token, { eventId, startsOn: iso(0), endsOn: iso(4) });
  assert.equal(over.status, 409);
  assert.match(((await over.json()) as { error: string }).error, /at most/);
  assert.equal(await prisma.homepageBanner.count({ where: { organizerId: owner.organizerId } }), MAX_OPEN_REQUESTS_PER_ORGANIZER, "the refused upload left no row");

  // Validation of the review.
  const patch = (id: string, body: unknown) => api(`/api/platform/homepage-banners/${id}`, admin, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await patch(ids[0], {})).status, 400);
  assert.equal((await patch(ids[0], { status: "LIVE" })).status, 400);
  assert.equal((await patch(ids[0], { startsOn: iso(5), endsOn: iso(2) })).status, 400);
  assert.equal((await patch("missing", { status: "APPROVED" })).status, 404);

  // The slider holds five at once: with five others already live, one more cannot start today.
  const other = await bootstrapOrganizer(baseUrl, "banner-fill", ts + 11);
  organizerIds.push(other.organizerId);
  const otherEvent = await publishedEventFor(other.firstExhibitionId);
  await prisma.homepageBanner.deleteMany({ where: { status: "APPROVED", startsAt: { lte: new Date() }, endsAt: { gt: new Date() } } });
  for (let i = 0; i < 5; i += 1) {
    await prisma.homepageBanner.create({ data: { organizerId: other.organizerId, eventId: otherEvent, imageUrl: `/uploads/homepage-banners/fill-${i}.png`, status: "APPROVED", startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) } });
  }
  const full = await patch(ids[0], { status: "APPROVED" });
  assert.equal(full.status, 409);
  assert.match(((await full.json()) as { error: string }).error, /already live/);
  // Starting it tomorrow is fine.
  const later = await patch(ids[0], { status: "APPROVED", startsOn: iso(1), endsOn: iso(3) });
  assert.equal(later.status, 200, JSON.stringify(await later.clone().json()));
  await prisma.homepageBanner.deleteMany({ where: { organizerId: other.organizerId } });
});

test("homepage spotlight: organizers with live events and public performers only", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "spotlight", ts + 20);
  organizerIds.push(owner.organizerId);
  const eventId = await publishedEventFor(owner.firstExhibitionId);
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { slug: `spotlight-${ts}`, name: "Spotlight Events Co" } });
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

  // A private event takes its organizer and performers off the homepage.
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "private" } });
  const after = (await (await fetch(`${baseUrl}/api/public/home/spotlight`)).json()) as { organizers: Array<{ slug: string }>; performers: Array<{ name: string }> };
  assert.ok(!after.organizers.some((o) => o.slug === `spotlight-${ts}`));
  assert.ok(!after.performers.some((p) => p.name === "Asha Rao"));
});
