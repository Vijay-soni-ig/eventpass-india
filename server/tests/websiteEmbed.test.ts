import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { embedPageHtml, money } from "../src/lib/embedPage";
import type { PublishedFloorPlanResult } from "../src/lib/floorPlanQueries";
import { embedDomain, embedFrameAncestors, MAX_EMBED_DOMAINS } from "../src/lib/websiteEmbed";
import { bootstrapOrganizer, cleanupOrganizers, createExhibition, setSubscription } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** Tickets and the stall map on an organizer's own website. */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let owner: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let other: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let eventId = "";
let otherEventId = "";
let exhibitionId = "";
let freeStall = "";
let soldStall = "";
const settings = "/api/organizer/website-embed";

async function call<T = { domains: string[] }>(method: string, url: string, status: number, body?: unknown, token = owner.token): Promise<T> {
  const res = await fetch(`${baseUrl}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  assert.equal(res.status, status, `${method} ${url}: ${text}`);
  return JSON.parse(text) as T;
}
const page = async (id = eventId, query = "") => {
  const res = await fetch(`${baseUrl}/embed/event/${id}${query}`);
  return { status: res.status, headers: res.headers, html: await res.text() };
};

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `embed-owner-${ts}`, ts);
  other = await bootstrapOrganizer(baseUrl, `embed-other-${ts}`, ts);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const made = await createExhibition(baseUrl, owner.token, `Textile <b>Expo</b> ${ts}`, {
    ticketTypes: [{ name: "Day pass", price: 0, quantity: 50, visible: true }, { name: "Secret", price: 0, quantity: 5, visible: false }],
    stalls: [{ code: "A1", price: 25000, size: "3m x 3m" }, { code: "A2", price: 25000, size: "3m x 3m" }],
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  exhibitionId = made.body.exhibition.id;
  eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).eventId!;
  otherEventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: other.firstExhibitionId } })).eventId!;
  const stalls = await prisma.stall.findMany({ where: { exhibitionId }, orderBy: { code: "asc" } });
  [freeStall, soldStall] = stalls.map((stall) => stall.id);
  await prisma.stall.update({ where: { id: soldStall }, data: { status: "sold", buyerName: "Private Person", buyerEmail: "private@example.com" } });
  const hall = await prisma.exhibitionHall.findFirst({ where: { exhibitionId } }) ?? await prisma.exhibitionHall.create({ data: { exhibitionId, name: "Hall 1" } });
  await prisma.floorPlan.create({
    data: {
      exhibitionId, hallId: hall.id, name: `Embed ${ts}`, status: "published", publishedAt: new Date(), canvasWidth: 400, canvasHeight: 200,
      objects: { create: [freeStall, soldStall].map((stallId, i) => ({ stallId, x: 10 + i * 100, y: 10, width: 80, height: 60 })) },
    },
  });
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId, moduleType: "FLOOR_PLAN" } }, create: { eventId, moduleType: "FLOOR_PLAN", enabled: true }, update: { enabled: true } });
});

after(async () => {
  await cleanupOrganizers([owner.organizerId, other.organizerId]);
  await stop();
  await prisma.$disconnect();
});

test("a website address becomes a plain host name, and anything that could widen the header is refused", () => {
  assert.equal(embedDomain("https://www.MyExpo.com/tickets?x=1"), "myexpo.com");
  assert.equal(embedDomain("expo.example.co.in"), "expo.example.co.in");
  for (const bad of ["", "*.com", "https://*.example.com", "com", "localhost", "https://127.0.0.1", "https://[::1]/", "example.com:8443", "javascript:alert(1)", "https://user:pw@example.com", "a.local", "example.com;script-src *", "example.com https://evil.example"]) {
    assert.equal(embedDomain(bad), null, bad);
  }
  assert.equal(embedFrameAncestors([]), "'self'");
  assert.equal(embedFrameAncestors(["myexpo.com", "bad host;"]), "'self' https://myexpo.com https://www.myexpo.com");
});

test("only the organizer's approved websites may show the page, and removing one takes effect at once", async () => {
  assert.match((await page()).headers.get("content-security-policy")!, /frame-ancestors 'self'$/);
  assert.deepEqual((await call("POST", `${settings}/domains`, 200, { eventId, website: "https://www.textile-expo.example/home" })).domains, ["textile-expo.example"]);
  assert.deepEqual((await call("POST", `${settings}/domains`, 200, { eventId, website: "textile-expo.example" })).domains, ["textile-expo.example"], "the same website is kept once");
  const open = await page();
  assert.match(open.headers.get("content-security-policy")!, /frame-ancestors 'self' https:\/\/textile-expo\.example https:\/\/www\.textile-expo\.example$/);
  assert.equal(open.headers.get("x-frame-options"), null);
  assert.match((await page(otherEventId)).headers.get("content-security-policy")!, /frame-ancestors 'self'$/, "another organizer's events are not opened to it");
  await call("DELETE", `${settings}/domains/textile-expo.example?eventId=${eventId}`, 200);
  assert.match((await page()).headers.get("content-security-policy")!, /frame-ancestors 'self'$/);
});

test("every other page stays closed to frames", async () => {
  for (const url of ["/api/health", `/share/event/${eventId}`]) {
    const res = await fetch(`${baseUrl}${url}`);
    assert.equal(res.headers.get("x-frame-options"), "DENY", url);
    assert.match(res.headers.get("content-security-policy")!, /frame-ancestors 'none'/, url);
  }
});

test("another organizer can neither read nor change the list; bad addresses and an eleventh website are refused", async () => {
  await call("GET", `${settings}?eventId=${eventId}`, 404, undefined, other.token);
  await call("POST", `${settings}/domains`, 404, { eventId, website: "evil.example" }, other.token);
  await call("DELETE", `${settings}/domains/a.example?eventId=${eventId}`, 404, undefined, other.token);
  await call("POST", `${settings}/domains`, 400, { eventId, website: "not a website" });
  await Promise.all(Array.from({ length: MAX_EMBED_DOMAINS + 3 }, (_, i) => fetch(`${baseUrl}${settings}/domains`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` }, body: JSON.stringify({ eventId, website: `site${i}.example` }) })));
  assert.equal((await call("GET", `${settings}?eventId=${eventId}`, 200)).domains.length, MAX_EMBED_DOMAINS);
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { embedDomains: [] } });
});

test("shows tickets and the stall map as a buyer sees them, with nothing private and no code from the organizer's text", async () => {
  const { status, html } = await page();
  assert.equal(status, 200);
  assert.ok(html.includes("Textile &lt;b&gt;Expo&lt;/b&gt;") && !html.includes("<b>Expo"));
  assert.ok(html.includes("Day pass") && !html.includes("Secret"));
  assert.match(html, new RegExp(`/event/${eventId}/tickets\\?ticket=[^"]+utm_source=website`));
  assert.ok(html.includes(`/event/${eventId}/exhibit?stall=${freeStall}`), "a free stall opens that stall");
  assert.ok(!html.includes(`stall=${soldStall}`), "a booked stall is no link");
  assert.ok(html.includes("1 of 2 free") && html.includes("₹25,000"));
  assert.ok(!html.includes("Private Person") && !html.includes("private@example.com"));
  assert.ok(!/style="|<style|onclick/.test(html), "the page's own rules allow no inline code or styles");
});

test("shows only what was asked for, and no map once the floor plan is switched off", async () => {
  const tickets = (await page(eventId, "?show=tickets")).html;
  assert.ok(tickets.includes("Day pass") && !tickets.includes("<svg"));
  const stalls = (await page(eventId, "?show=stalls")).html;
  assert.ok(!stalls.includes("Day pass") && stalls.includes("<svg"));
  await prisma.eventModuleEnablement.update({ where: { eventId_moduleType: { eventId, moduleType: "FLOOR_PLAN" } }, data: { enabled: false } });
  const off = (await page(eventId, "?show=stalls")).html;
  assert.ok(!off.includes("<svg") && off.includes("1 of 2 free"));
  await prisma.eventModuleEnablement.update({ where: { eventId_moduleType: { eventId, moduleType: "FLOOR_PLAN" } }, data: { enabled: true } });
});

test("a draft, a private event, a suspended organizer and an unknown id all read the same", async () => {
  const missing = (await page("00000000-0000-4000-8000-000000000000")).html;
  const same = async (why: string) => { const got = await page(); assert.equal(got.status, 404, why); assert.equal(got.html, missing, why); };
  await prisma.event.update({ where: { id: eventId }, data: { status: "DRAFT" } });
  await same("draft");
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED", visibility: "private" } });
  await same("private");
  await prisma.event.update({ where: { id: eventId }, data: { visibility: "public" } });
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { suspended: true } });
  await same("suspended");
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { suspended: false } });
  assert.equal((await page("not-an-id")).status, 404);
});

test("a hall with nothing left shows its map but does not ask for a choice", () => {
  const plan = { hall: { name: "Hall 1" }, canvasWidth: 100, canvasHeight: 100, objects: [], elements: [] } as unknown as PublishedFloorPlanResult;
  const html = (available: number) => embedPageHtml({ siteUrl: "https://x.example", event: { id: "e", title: "Expo", when: null, place: null }, show: "stalls", tickets: null, stalls: { types: [{ stallType: "standard", size: null, priceFrom: 100, priceTo: 100, available, total: 4 }], plans: [plan] }, ended: false });
  assert.ok(html(1).includes("Choose a free stall"));
  assert.ok(html(0).includes("Hall 1") && !html(0).includes("Choose a free stall"));
});

test("an ended event offers nothing to buy", () => {
  const html = embedPageHtml({ siteUrl: "https://x.example", event: { id: "e", title: "Old", when: null, place: null }, show: "both", tickets: null, stalls: null, ended: true });
  assert.ok(html.includes("This event has ended") && !html.includes('class="btn'));
  assert.equal(money(1234.5), "₹1,234.50");
  assert.equal(money(0), "Free");
});
