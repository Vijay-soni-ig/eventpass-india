import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { landingCopy, landingPath } from "../src/lib/landingPages";

// Search landing pages: /events/in/:city, /events/category/:category, /events/in/:city/:category.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const citySlugValue = `landtown-${ts}`;
const cityName = `Landtown${ts}`;
const aliasName = `Landtwn${ts}`;
const musicSlug = `land-music-${ts}`;
const techSlug = `land-tech-${ts}`;
const emptySlug = `land-empty-${ts}`;
const userIds: string[] = [];
const organizerIds: string[] = [];
const eventIds: string[] = [];
const categoryIds: string[] = [];
let cityId: string;

const get = (path: string) => fetch(`${baseUrl}${path}`);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const user = await prisma.user.create({ data: { email: `landing-${ts}@example.test`, passwordHash: "x", fullName: "Landing Owner" } });
  userIds.push(user.id);
  const organizer = await prisma.organizer.create({ data: { name: `Landing Org ${ts}`, slug: `landing-org-${ts}` } });
  organizerIds.push(organizer.id);
  cityId = (await prisma.city.create({ data: { name: cityName, slug: citySlugValue, aliases: [aliasName.toLowerCase()] } })).id;
  const [music, tech, empty] = await Promise.all([musicSlug, techSlug, emptySlug].map((slug, i) => prisma.eventCategory.create({ data: { name: ["Land Music", "Land Tech", "Land Empty"][i], slug } })));
  categoryIds.push(music.id, tech.id, empty.id);

  const future = (days: number) => new Date(Date.now() + days * 86_400_000);
  const base = { organizerId: organizer.id, ownerId: user.id, eventType: "CONFERENCE" as const, status: "PUBLISHED" as const, visibility: "public" as const };
  const make = async (title: string, extra: Record<string, unknown>) => {
    const event = await prisma.event.create({ data: { ...base, title: `${title} ${ts}`, startDate: future(10), endDate: future(11), ...extra } as never });
    eventIds.push(event.id);
    return event;
  };
  await make("Jazz Night", { city: cityName, categoryId: music.id, startDate: future(5), endDate: future(5) });
  await make("Rock Fest", { city: aliasName, categoryId: music.id });
  await make("Dev Summit", { city: cityName, categoryId: tech.id });
  await make("Draft Gig", { city: cityName, categoryId: music.id, status: "DRAFT" });
  await make("Private Gig", { city: cityName, categoryId: music.id, visibility: "private" });
  await make("Old Gig", { city: cityName, categoryId: music.id, startDate: future(-20), endDate: future(-19) });
  await make("Other Town Gig", { city: `Elsewhere${ts}`, categoryId: music.id });
});

after(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.eventCategory.deleteMany({ where: { id: { in: categoryIds } } });
    await prisma.city.deleteMany({ where: { id: cityId } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("the path helper builds the three address shapes", () => {
  assert.equal(landingPath("pune", null), "/events/in/pune");
  assert.equal(landingPath(null, "music"), "/events/category/music");
  assert.equal(landingPath("pune", "music"), "/events/in/pune/music");
});

test("the copy names the place, the count and the next event, and reads right for one event", () => {
  const copy = landingCopy({ cityName: "Pune", categoryName: null, total: 1, nextEvent: { title: "Dev Summit", startDate: "2027-03-05" }, categories: [{ name: "Tech", slug: "tech", count: 1 }], cities: [] });
  assert.equal(copy.heading, "Events in Pune");
  assert.match(copy.intro[0], /^1 upcoming event is listed in Pune on ExhibitTix\. The next one is Dev Summit on 5 March 2027\./);
  assert.match(copy.intro[1], /going to Tech/);
  assert.ok(copy.description.length <= 300);
  const category = landingCopy({ cityName: null, categoryName: "Music", total: 3, nextEvent: null, categories: [], cities: [{ name: "Pune", slug: "pune", count: 2 }, { name: "Delhi", slug: "delhi", count: 1 }] });
  assert.equal(category.heading, "Music events in India");
  assert.match(category.intro[1], /Pune and Delhi/);
});

test("a city page counts its live upcoming events, merges the alias, and offers its categories", async () => {
  const res = await get(`/api/public/landing?city=${citySlugValue}`);
  assert.equal(res.status, 200);
  const { page } = await res.json();
  assert.equal(page.kind, "city");
  assert.equal(page.path, `/events/in/${citySlugValue}`);
  assert.deepEqual(page.city, { name: cityName, slug: citySlugValue });
  assert.equal(page.total, 3, "two music events (one under the alias) and one tech event; draft, private and past are left out");
  assert.deepEqual(page.categories.map((c: { slug: string; count: number }) => [c.slug, c.count]), [[musicSlug, 2], [techSlug, 1]]);
  assert.match(page.nextEvent.title, /^Jazz Night/);
  assert.deepEqual(page.topEvents.map((e: { title: string }) => e.title.split(" ")[0]), ["Jazz", "Rock", "Dev"].filter(Boolean), "soonest first");
  assert.equal(page.copy.heading, `Events in ${cityName}`);
  assert.ok(page.copy.faqs.length >= 3);
});

test("a city and category page narrows the list, and a category page lists its cities", async () => {
  const combo = (await (await get(`/api/public/landing?city=${citySlugValue}&category=${musicSlug}`)).json()).page;
  assert.equal(combo.kind, "city-category");
  assert.equal(combo.total, 2);
  assert.equal(combo.copy.heading, `Land Music events in ${cityName}`);
  assert.equal(combo.path, `/events/in/${citySlugValue}/${musicSlug}`);

  const category = (await (await get(`/api/public/landing?category=${musicSlug}`)).json()).page;
  assert.equal(category.kind, "category");
  assert.equal(category.total, 3, "the two in the city and the one elsewhere");
  const cityFacet = category.cities.find((c: { slug: string }) => c.slug === citySlugValue);
  assert.equal(cityFacet.count, 2);
});

test("unknown or empty pages are 404, and a request that names nothing is 400", async () => {
  assert.equal((await get("/api/public/landing?city=no-such-city-here")).status, 404);
  assert.equal((await get(`/api/public/landing?category=${emptySlug}`)).status, 404, "a category with no upcoming events has no page");
  assert.equal((await get(`/api/public/landing?city=${citySlugValue}&category=${emptySlug}`)).status, 404);
  assert.equal((await get("/api/public/landing")).status, 400);
  assert.equal((await get("/api/public/landing?city=Not%20A%20Slug!")).status, 400);
});

test("the sitemap lists the pages that have events and none that do not", async () => {
  const body = await (await get("/sitemap.xml")).text();
  const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.includes(`https://exhibittix.com/events/in/${citySlugValue}`));
  assert.ok(locs.includes(`https://exhibittix.com/events/category/${musicSlug}`));
  assert.ok(locs.includes(`https://exhibittix.com/events/in/${citySlugValue}/${techSlug}`));
  assert.ok(!locs.some((loc) => loc.includes(emptySlug)), "an empty category is not listed");
  assert.equal(new Set(locs).size, locs.length, "no duplicates");
});

test("the crawler page carries the heading, text, event links and structured data, and 404s for an empty page", async () => {
  const res = await get(`/share/landing?city=${citySlugValue}&category=${musicSlug}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes(`<link rel="canonical" href="https://exhibittix.com/events/in/${citySlugValue}/${musicSlug}">`));
  assert.ok(html.includes(`<h1>Land Music events in ${cityName}</h1>`));
  assert.match(html, /<a href="https:\/\/exhibittix\.com\/event\/[0-9a-f-]{36}">Jazz Night/);
  assert.ok(!html.includes("Draft Gig") && !html.includes("Private Gig") && !html.includes("Old Gig"));
  assert.match(html, /"@type":"ItemList"/);
  assert.match(html, /"@type":"BreadcrumbList"/);
  assert.equal((await get(`/share/landing?category=${emptySlug}`)).status, 404);
  assert.equal((await get("/share/landing")).status, 404);
});

test("the browse-by links list the busiest cities and categories that have events", async () => {
  const body = await (await get("/api/public/landing-links")).json();
  assert.ok(body.cities.length <= 12 && body.categories.length <= 12);
  for (const item of [...body.cities, ...body.categories]) assert.ok(item.count > 0 && /^[a-z0-9-]+$/.test(item.slug));
});
