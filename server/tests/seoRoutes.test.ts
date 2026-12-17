import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "./helpers/testServer";
import { MARKETING_SITEMAP_PATHS } from "../src/routes/sitemap";
import { prisma } from "../src/lib/prisma";

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});
after(async () => {
  await stop();
  await prisma.$disconnect();
});

test("sitemap.xml is XML and lists every marketing page", async () => {
  const res = await fetch(`${baseUrl}/sitemap.xml`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /xml/);
  const body = await res.text();
  assert.match(body, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  for (const p of MARKETING_SITEMAP_PATHS) {
    assert.ok(locs.includes(`https://exhibittix.com${p}`), `sitemap is missing ${p}`);
  }
});

test("sitemap.xml never lists private, noindex or duplicate-content URLs", async () => {
  const body = await (await fetch(`${baseUrl}/sitemap.xml`)).text();
  const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  const forbidden = [/^\/auth/, /^\/dashboard/, /^\/organizer\//, /^\/organizer$/, /^\/organizer-demo/, /^\/exhibitor-dashboard/, /^\/platform/, /^\/my-tickets/, /^\/book/, /^\/account/, /^\/api/, /^\/exhibition\//];
  for (const loc of locs) {
    for (const pattern of forbidden) assert.doesNotMatch(loc, pattern, `${loc} must not be in the sitemap`);
  }
  assert.equal(new Set(locs).size, locs.length, "sitemap URLs must be unique");
});

test("robots.txt route declares the sitemap and keeps /organizers crawlable", async () => {
  const res = await fetch(`${baseUrl}/robots.txt`);
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /Sitemap: https:\/\/[^\s]+\/sitemap\.xml/);
  assert.match(body, /Disallow: \/organizer\//);
  assert.doesNotMatch(body, /^Disallow: \/organizer$/m);
});

test("sitemap.xml lists public organizer profiles only, never hidden or suspended ones", async () => {
  const tag = Date.now();
  const [visible, hidden, suspended] = await Promise.all([
    prisma.organizer.create({ data: { name: "Sitemap Visible", slug: `sitemap-visible-${tag}`, publicProfileEnabled: true } }),
    prisma.organizer.create({ data: { name: "Sitemap Hidden", slug: `sitemap-hidden-${tag}`, publicProfileEnabled: false } }),
    prisma.organizer.create({ data: { name: "Sitemap Suspended", slug: `sitemap-suspended-${tag}`, publicProfileEnabled: true, suspended: true } }),
  ]);
  try {
    const body = await (await fetch(`${baseUrl}/sitemap.xml`)).text();
    assert.ok(body.includes(`https://exhibittix.com/organizers/${visible.slug}</loc>`), "public organizer profile must be listed");
    assert.ok(!body.includes(hidden.slug!), "a profile the organizer has not made public must not be listed");
    assert.ok(!body.includes(suspended.slug!), "a suspended organizer must not be listed");
  } finally {
    await prisma.organizer.deleteMany({ where: { id: { in: [visible.id, hidden.id, suspended.id] } } });
  }
});

test("/share/event/:id gives chat apps the event's own title, picture and details, only for published public events", async () => {
  const tag = Date.now();
  const user = await prisma.user.create({ data: { email: `share-${tag}@example.test`, passwordHash: "x", fullName: "Share Owner" } });
  const organizer = await prisma.organizer.create({ data: { name: `Share Org ${tag}`, slug: `share-org-${tag}` } });
  const base = { organizerId: organizer.id, ownerId: user.id, eventType: "CONFERENCE" as const, startDate: new Date("2027-03-05"), endDate: new Date("2027-03-06"), city: "Pune", venue: "Hall <1>" };
  const live = await prisma.event.create({ data: { ...base, title: `Share <b>Summit</b> ${tag}`, status: "PUBLISHED", visibility: "public", coverImageUrl: "/api/storage/public/cover.jpg" } });
  const draft = await prisma.event.create({ data: { ...base, title: `Share Draft ${tag}`, status: "DRAFT", visibility: "public" } });
  const hidden = await prisma.event.create({ data: { ...base, title: `Share Hidden ${tag}`, status: "PUBLISHED", visibility: "private" } });
  try {
    const res = await fetch(`${baseUrl}/share/event/${live.id}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /html/);
    const html = await res.text();
    assert.ok(html.includes(`<link rel="canonical" href="https://exhibittix.com/event/${live.id}">`));
    assert.ok(html.includes(`property="og:image" content="https://exhibittix.com/api/storage/public/cover.jpg"`), "relative cover becomes absolute");
    assert.ok(html.includes("Pune"), "city is in the preview");
    assert.ok(!html.includes("<b>Summit</b>") && !html.includes("Hall <1>"), "event text is escaped");
    assert.ok(html.includes("&lt;b&gt;Summit&lt;/b&gt;"));
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1]);
    assert.equal(ld.eventStatus, "https://schema.org/EventScheduled");
    assert.equal(ld.eventAttendanceMode, "https://schema.org/OfflineEventAttendanceMode");
    assert.equal(ld.offers, undefined, "no ticket types means no offers are invented");
    await prisma.eventTicketType.createMany({ data: [
      { eventId: live.id, name: "General", price: 499, currency: "INR", capacity: 100, status: "ACTIVE", sortOrder: 1 },
      { eventId: live.id, name: "Old tier", price: 99, currency: "INR", capacity: 10, status: "ARCHIVED", sortOrder: 2 },
      { eventId: live.id, name: "Ended sale", price: 199, currency: "INR", capacity: 10, status: "ACTIVE", sortOrder: 3, saleEndsAt: new Date("2020-01-01") },
    ] });
    const priced = await (await fetch(`${baseUrl}/share/event/${live.id}`)).text();
    const pricedLd = JSON.parse(priced.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1]);
    assert.deepEqual(pricedLd.offers.map((o: { name: string; price: string }) => [o.name, o.price]), [["General", "499.00"]], "only active, on-sale tickets become offers");
    assert.ok(priced.includes("General: ₹499"), "visible ticket price text for readers that skip JSON-LD");
    assert.ok(!priced.includes("Old tier") && !priced.includes("Ended sale"));
    await prisma.event.update({ where: { id: live.id }, data: { attendanceMode: "ONLINE", onlineJoinUrl: "https://meet.example.com/secret-room" } });
    const online = await (await fetch(`${baseUrl}/share/event/${live.id}`)).text();
    assert.ok(online.includes("OnlineEventAttendanceMode"));
    assert.ok(!online.includes("secret-room"), "the join link never appears on a public page");
    for (const e of [draft, hidden]) assert.equal((await fetch(`${baseUrl}/share/event/${e.id}`)).status, 404, `${e.title} must not be previewed`);
    assert.equal((await fetch(`${baseUrl}/share/event/not-an-id`)).status, 404);
  } finally {
    await prisma.event.deleteMany({ where: { id: { in: [live.id, draft.id, hidden.id] } } });
    await prisma.organizer.delete({ where: { id: organizer.id } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});
