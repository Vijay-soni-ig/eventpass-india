import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { runSearch, sizeOf, wordScore, type AssistantSearch } from "../src/lib/ai/expoAssistant";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** The expo assistant: what the AI chooses is only a search, and every fact in an answer is read from our data. */

const ts = Date.now();
const YEAR = new Date().getFullYear() + 1;
const TOPIC = `zq${ts.toString(36)}`; // a word no other event has
const day = (md: string) => new Date(`${YEAR}-${md}T00:00:00.000Z`);
const ask = (over: Partial<AssistantSearch>): AssistantSearch => ({
  language: "en", about: "expos", words: [TOPIC], city: null, state: null, dateFrom: null, dateTo: null, freeEntry: false,
  maxPrice: null, widthMetres: null, depthMetres: null, stallType: null, helpTopic: null, ...over,
});

let baseUrl = "";
let stop: () => Promise<void>;
let owner: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let otherId = "";
let service: http.Server;
let requests: unknown[] = [];
let answer: unknown;
const env = { key: process.env.ANTHROPIC_API_KEY, url: process.env.ANTHROPIC_BASE_URL };
let settingsBefore: number | null = null;
const ids = { surat: "", baroda: "", draft: "", over: "", listing: "" };

const limit = (rupees: number | null) => prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { aiMonthlyLimitInr: rupees }, create: { id: "singleton", aiMonthlyLimitInr: rupees } });

async function expo(title: string, city: string, start: string, end: string, over: { status?: "PUBLISHED" | "DRAFT"; stalls?: Array<{ size: string; price: number; status?: "available" | "sold"; stallType?: "corner" | "standard" }>; ticket?: number; year?: number }) {
  const shift = (d: Date) => (over.year ? new Date(d.toISOString().replace(String(YEAR), String(over.year))) : d);
  const dates = { startDate: shift(day(start)), endDate: shift(day(end)) };
  const event = await prisma.event.create({
    data: {
      organizerId: owner.organizerId, ownerId: owner.userId, title, city, venue: "Test Hall", eventType: "EXHIBITION", status: over.status ?? "PUBLISHED", ...dates,
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "EXHIBITORS", enabled: true }] },
    },
  });
  await prisma.exhibition.create({
    data: {
      ownerId: owner.userId, organizerId: owner.organizerId, eventId: event.id, name: title, status: over.status === "DRAFT" ? "draft" : "live", ...dates,
      stalls: { create: (over.stalls ?? []).map((s, i) => ({ code: `S${i + 1}`, ...s })) },
      ...(over.ticket !== undefined ? { ticketTypes: { create: [{ name: "Entry", price: over.ticket, quantity: 100, visible: true }] } } : {}),
    },
  });
  return event.id;
}

before(async () => {
  service = http.createServer((req, res) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      requests.push(JSON.parse(data));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", stop_sequence: null,
        content: [{ type: "text", text: JSON.stringify(answer) }], usage: { input_tokens: 1200, output_tokens: 200 },
      }));
    });
  });
  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = "test-key";
  settingsBefore = (await prisma.platformSettings.findUnique({ where: { id: "singleton" } }))?.aiMonthlyLimitInr ?? null;
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `assistant-${ts}`, ts);
  ids.surat = await expo(`${TOPIC} Textile Fair`, "Surat", "02-10", "02-12", {
    ticket: 0,
    stalls: [
      { size: "3x3m", price: 25000, stallType: "standard" }, { size: "3m x 3m", price: 38000, stallType: "corner" },
      { size: "3x3m", price: 20000, status: "sold" }, { size: "6 x 3 m", price: 60000 },
    ],
  });
  ids.baroda = await expo(`${TOPIC} Machine Expo`, "Vadodara", "04-01", "04-03", { ticket: 150, stalls: [{ size: "4x4", price: 90000 }] });
  ids.draft = await expo(`${TOPIC} Secret Draft`, "Surat", "02-10", "02-12", { status: "DRAFT", ticket: 0, stalls: [{ size: "3x3m", price: 1 }] });
  ids.over = await expo(`${TOPIC} Finished Fair`, "Surat", "02-10", "02-12", { year: YEAR - 3, ticket: 0, stalls: [{ size: "3x3m", price: 1 }] });
  const listing = await prisma.expoListing.create({
    data: { slug: `${TOPIC}-listed`, name: `${TOPIC} Listed Show`, city: "Rajkot", state: "Gujarat", startDate: day("03-05"), endDate: day("03-07"), officialUrl: "https://example.com", sourceUrl: "https://example.com", checkedAt: new Date(), status: "PUBLISHED" },
  });
  ids.listing = listing.id;
  const business = await prisma.exhibitorBusiness.create({ data: { ownerId: owner.userId, companyName: `Kiran ${TOPIC} Dyes`, products: "Reactive dyes, Packing machines", businessType: "Chemicals" } });
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { eventId: ids.surat } });
  await prisma.exhibitionExhibitor.create({ data: { exhibitionId: exhibition.id, exhibitorBusinessId: business.id, status: "confirmed", confirmedAt: new Date(), boothNumber: "A-7" } });
  const other = await prisma.user.create({ data: { email: `assistant-other-${ts}@example.com`, passwordHash: "x", fullName: "Other" } });
  otherId = other.id;
  const waiting = await prisma.exhibitorBusiness.create({ data: { ownerId: other.id, companyName: `Waiting ${TOPIC}`, products: "Reactive dyes" } });
  await prisma.exhibitionExhibitor.create({ data: { exhibitionId: exhibition.id, exhibitorBusinessId: waiting.id, status: "applied" } });
});

beforeEach(async () => {
  requests = [];
  answer = ask({});
  await prisma.aiUsage.deleteMany({});
  await limit(1000);
});

after(async () => {
  await prisma.aiUsage.deleteMany({});
  await limit(settingsBefore);
  if (env.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = env.key;
  if (env.url === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = env.url;
  await prisma.expoListing.deleteMany({ where: { slug: `${TOPIC}-listed` } });
  await cleanupOrganizers([owner.organizerId]);
  await prisma.user.deleteMany({ where: { id: otherId } });
  await stop();
  await new Promise((resolve) => service.close(resolve));
  await prisma.$disconnect();
});

const names = (a: Awaited<ReturnType<typeof runSearch>>) => (a.about === "expos" ? a.expos.map((e) => e.name.replace(`${TOPIC} `, "")) : assert.fail(a.about));

test("expos: only public ones ahead, with the dates and prices we hold", async () => {
  const all = await runSearch(ask({}));
  assert.deepEqual(names(all), ["Textile Fair", "Listed Show", "Machine Expo"], "no draft, nothing that ended, soonest first");
  assert.ok(all.about === "expos");
  assert.deepEqual(all.expos[0], { kind: "event", path: `/event/${ids.surat}`, name: `${TOPIC} Textile Fair`, startDate: `${YEAR}-02-10`, endDate: `${YEAR}-02-12`, venue: "Test Hall", city: "Surat", ticket: { from: 0, soldOut: false } });
  assert.deepEqual([all.expos[1].kind, all.expos[1].ticket], ["listing", null], "we never say what entry costs at an expo we only list");
  assert.deepEqual(names(await runSearch(ask({ state: "Gujarat", dateFrom: `${YEAR}-03-01`, dateTo: `${YEAR}-03-31` }))), ["Listed Show"]);
  assert.deepEqual(names(await runSearch(ask({ freeEntry: true }))), ["Textile Fair"]);
  assert.deepEqual(names(await runSearch(ask({ maxPrice: 200 }))), ["Textile Fair", "Machine Expo"]);
});

test("a city is found by its other spelling", async () => {
  const city = await prisma.city.findFirst({ where: { name: "Vadodara" } });
  const made = city ? null : await prisma.city.create({ data: { name: "Vadodara", slug: `vadodara-${ts}`, state: "Gujarat", aliases: ["baroda"] } });
  if (city && !city.aliases.includes("baroda")) await prisma.city.update({ where: { id: city.id }, data: { aliases: [...city.aliases, "baroda"] } });
  const found = await runSearch(ask({ city: "Baroda" }));
  assert.deepEqual([names(found), found.understood.place], [["Machine Expo"], "Vadodara"]);
  if (made) await prisma.city.delete({ where: { id: made.id } });
});

test("nothing fits: one choice is left out and the answer says which", async () => {
  const later = await runSearch(ask({ city: "Surat", dateFrom: `${YEAR}-06-01`, dateTo: `${YEAR}-06-30` }));
  assert.ok(later.about === "expos");
  assert.deepEqual([names(later), later.dropped], [["Textile Fair"], ["dates"]]);
  const none = await runSearch(ask({ words: [`nothing${TOPIC}`], city: "Surat", freeEntry: true }));
  assert.ok(none.about === "expos");
  assert.deepEqual([none.total, none.dropped], [0, []], "the topic itself is never left out");
});

test("stalls: free ones that fit the size and the price, in either writing of the size", async () => {
  const found = await runSearch(ask({ about: "stalls", city: "Surat", maxPrice: 40000, widthMetres: 3, depthMetres: 3 }));
  assert.ok(found.about === "stalls");
  assert.deepEqual(found.stalls.map((s) => [s.path, s.free, s.priceFrom, s.priceTo, s.sizes]), [[`/event/${ids.surat}/exhibit`, 2, 25000, 38000, ["3 × 3 m"]]]);
  assert.deepEqual([found.understood.size, found.understood.maxPrice, found.dropped], ["3 × 3 m", 40000, []]);
  const cheap = await runSearch(ask({ about: "stalls", city: "Surat", maxPrice: 500 }));
  assert.ok(cheap.about === "stalls");
  assert.deepEqual([cheap.stalls[0].free, cheap.dropped], [3, ["price"]]);
  const corner = await runSearch(ask({ about: "stalls", stallType: "corner" }));
  assert.ok(corner.about === "stalls");
  assert.deepEqual([corner.total, corner.stalls[0].priceFrom], [1, 38000]);
});

test("exhibitors: confirmed ones only, with what they show and where they stand", async () => {
  const found = await runSearch(ask({ about: "exhibitors", words: ["packing machine"], city: "Surat" }));
  assert.ok(found.about === "exhibitors");
  const mine = found.exhibitors.find((e) => e.company.includes(TOPIC));
  assert.deepEqual([mine?.shows, mine?.stall, mine?.path], ["Packing machines", "A-7", `/event/${ids.surat}`]);
  const tools = await prisma.exhibitorBusiness.update({ where: { ownerId: owner.userId }, data: { products: "Machine tools" } });
  const none = await runSearch(ask({ about: "exhibitors", words: ["packing machine"], city: "Surat" }));
  assert.ok(none.about === "exhibitors");
  assert.equal(none.exhibitors.some((e) => e.company === tools.companyName), false, "any other machine is not a packing machine");
  await prisma.exhibitorBusiness.update({ where: { id: tools.id }, data: { products: "Reactive dyes, Packing machines" } });
  const dyes = await runSearch(ask({ about: "exhibitors", words: [TOPIC, "reactive dyes"] }));
  assert.ok(dyes.about === "exhibitors");
  assert.equal(dyes.exhibitors.some((e) => e.company.startsWith("Waiting")), false, "an application is not shown");
});

test("whatever the AI sends is held to what the searches accept", async () => {
  const odd = await runSearch(ask({ words: ["expo", TOPIC, "x".repeat(500)], dateFrom: `${YEAR}-02-31`, dateTo: "2001-01-01", maxPrice: -5, widthMetres: 9999, depthMetres: 3, city: "'; drop table events; --" }));
  assert.ok(odd.about === "expos");
  assert.deepEqual([odd.understood.dateFrom, odd.understood.dateTo, odd.understood.maxPrice, odd.understood.size], [null, null, null, null]);
  assert.deepEqual(odd.dropped, ["place"]);
  assert.equal(wordScore(["art"], [["Smart city", 5]]), 0);
  assert.equal(wordScore(["packaging", "pack"], [["Packaging machines", 5]]), 10);
  assert.deepEqual([sizeOf("4.5m × 3m"), sizeOf("large")], [[3, 4.5], null]);
});

async function post(body: unknown, token: string | null = owner.token) {
  const res = await fetch(`${baseUrl}/api/assistant`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as { language: string; expos: Array<{ name: string }>; error: string; code: string } };
}
const available = async () => ((await (await fetch(`${baseUrl}/api/assistant`)).json()) as { available: boolean }).available;

test("the question goes out without who asked, and the facts never come from the AI", async () => {
  answer = { ...ask({ language: "gu", city: "Surat" }), expos: [{ name: "Invented" }], price: 1 };
  const { status, body } = await post({ question: "સુરતમાં ટેક્સટાઇલ એક્સ્પો ક્યારે છે?", earlier: ["Any textile expo?"] });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.language, body.expos.length, body.expos[0].name], ["gu", 1, `${TOPIC} Textile Fair`]);
  const sent = JSON.stringify(requests[0]);
  assert.equal(sent.includes(owner.userId) || sent.includes(`assistant-${ts}`) || sent.includes(TOPIC), false);
  assert.ok(sent.includes("Any textile expo?") && sent.includes("સુરતમાં"));
  assert.equal(await prisma.aiUsage.count({ where: { feature: "expo_assistant", userId: owner.userId, status: "done" } }), 1);
});

test("needs an account, a real question, the switch, and leaves organizers their part of the limit", async () => {
  assert.equal((await post({ question: "Expos in Surat" }, null)).status, 401);
  assert.equal((await post({ question: " " })).status, 400);
  assert.equal((await post({ question: "x".repeat(301) })).status, 400);
  assert.equal(await available(), true);
  await prisma.aiUsage.create({ data: { feature: "expo_draft", model: "x", status: "done", costPaise: 65_000 } });
  assert.equal(await available(), false, "60% of the limit is used");
  const full = await post({ question: "Expos in Surat" });
  assert.deepEqual([full.status, full.body.code], [503, "AI_LIMIT_REACHED"]);
  assert.match(full.body.error, /normal search/);
  await limit(null);
  assert.equal((await post({ question: "Expos in Surat" })).body.code, "AI_OFF");
  assert.equal(requests.length, 0);
});
