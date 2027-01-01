import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { countPerDay, homeSections, indiaToday, type homeSections as Sections } from "../src/lib/homeSections";
import { startTestServer } from "./helpers/testServer";
import { createHomeFixtures } from "./helpers/homeFixtures";

const ts = Date.now().toString(36);
const city = `Testpur${ts}`;
const category = `Home Food ${ts}`;
let baseUrl: string;
let stop: () => Promise<void>;
let fixtures: Awaited<ReturnType<typeof createHomeFixtures>>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  fixtures = await createHomeFixtures(ts, city, [
    { title: "One", category, from: 0, to: 2, people: 9, price: 199, capacity: 500 },
    { title: "Two", category, from: 1, people: 8 },
    { title: "Three", category, from: 1, people: 7 },
    { title: "Four", category, from: 5, people: 6 },
    { title: "Five", category, from: 6, people: 5 },
    { title: "Six", category, from: 7, people: 4 },
    { title: "Seven", category, from: 8, people: 2 },
  ]);
});
after(async () => {
  await fixtures.cleanup();
  await prisma.eventCategory.deleteMany({ where: { name: category } });
  await stop();
});

const get = async (query = "") => {
  const res = await fetch(`${baseUrl}/api/public/home/sections${query}`);
  assert.equal(res.status, 200);
  return (await res.json()) as Awaited<ReturnType<typeof Sections>>;
};

test("home: an event counts on every day it runs, and one without an end date on its own day", () => {
  const today = new Date("2027-01-01T00:00:00.000Z");
  const days = countPerDay([{ startDate: new Date("2026-12-30"), endDate: new Date("2027-01-02") }, { startDate: new Date("2027-01-02"), endDate: null }, { startDate: null, endDate: null }], today);
  assert.equal(days.length, 12);
  assert.deepEqual(days.slice(0, 3), [{ date: "2027-01-01", count: 1 }, { date: "2027-01-02", count: 2 }, { date: "2027-01-03", count: 0 }]);
});

test("home: today is the day in India, also between midnight and half past five", () => {
  assert.equal(indiaToday(new Date("2026-12-31T19:00:00Z")).toISOString(), "2027-01-01T00:00:00.000Z");
});

test("home: the counts for a city match what the event list shows for it", async () => {
  const body = await get(`?city=${city.toUpperCase()}`);
  assert.equal(body.days.city, city.toUpperCase());
  assert.deepEqual(body.days.items.slice(0, 9).map((d) => d.count), [1, 3, 1, 0, 0, 1, 1, 1, 1]);
  const day = body.days.items[1].date;
  const list = await (await fetch(`${baseUrl}/api/public/events?city=${city}&dateFrom=${day}&dateTo=${day}`)).json() as { total: number };
  assert.equal(list.total, 3);
});

test("home: the top five are the events most people chose this week, in order, and too few people never make the list", async () => {
  const body = await get(`?city=${city}`);
  assert.equal(body.top.city, city);
  assert.deepEqual(body.top.events.map((e) => e.title), ["One", "Two", "Three", "Four", "Five"]);
  await prisma.eventInterest.updateMany({ where: { eventId: { in: fixtures.events.slice(0, 3).map((e) => e.id) } }, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } });
  assert.notEqual((await homeSections(city)).top.city, city, "last week's answers do not count, and three events are not five");
});

test("home: a private or cancelled event is counted nowhere", async () => {
  const [event] = fixtures.events;
  await prisma.event.update({ where: { id: event.id }, data: { visibility: "private" } });
  assert.deepEqual((await homeSections(city)).days.items.slice(0, 2).map((d) => d.count), [0, 2]);
  await prisma.event.update({ where: { id: event.id }, data: { visibility: "public", status: "CANCELLED" } });
  assert.equal((await homeSections(city)).days.items[0].count, 0);
  await prisma.event.update({ where: { id: event.id }, data: { status: "PUBLISHED" } });
});

test("home: brands are listed exhibitors with a paid stall, with hall and stall, the visitor's city first", async () => {
  const { brands } = await get(`?city=${city}`);
  const own = brands.filter((b) => b.name.endsWith(ts));
  assert.deepEqual(own.map((b) => b.name).sort(), [`Chai Theory ${ts}`, `Mitti Ceramics ${ts}`, `Volt Motors ${ts}`]);
  const mitti = own.find((b) => b.name.startsWith("Mitti"))!;
  assert.equal(mitti.place, "Hall 1, Stall A1");
  assert.equal(mitti.line, "Handmade pottery");
  await prisma.stall.updateMany({ where: { exhibitionExhibitor: { exhibitorBusinessId: fixtures.brands[0].id } }, data: { status: "reserved" } });
  assert.ok(!(await homeSections(city)).brands.some((b) => b.id === fixtures.brands[0].id), "an unpaid stall is not a promise");
});

test("home: reviews are comments the organizer picked, first name only, while the score counts every answer", async () => {
  const { reviews } = await get();
  assert.ok(reviews);
  assert.equal(reviews.quotes.length, 3);
  assert.deepEqual(reviews.quotes.map((q) => q.comment).sort(), [...fixtures.quotes].sort());
  assert.ok(reviews.quotes.every((q) => q.name && !/Shah|Patel|Joshi/.test(q.name)));
  assert.ok(reviews.count >= 15);
  assert.ok(reviews.bars.find((b) => b.stars === 2)!.percent > 0, "poor answers are in the score");
  assert.equal(reviews.quotes[0].next?.id, fixtures.events[0].id);
  await prisma.eventFeedback.updateMany({ where: { eventId: fixtures.past[0].id }, data: { removedAt: new Date() } });
  assert.ok(!(await homeSections(null)).reviews?.quotes.some((q) => q.event.id === fixtures.past[0].id), "a comment taken down is gone here too");
});

test("home: 'only N left' follows the organizer's Filling fast rule", async () => {
  const card = async () => ((await (await fetch(`${baseUrl}/api/public/events?city=${city}&limit=50`)).json()) as { events: Array<{ id: string; ticketSummary: { fewLeft?: number; minPrice: number } | null }> }).events.find((e) => e.id === fixtures.events[0].id)!.ticketSummary;
  assert.equal((await card())?.fewLeft, undefined);
  await prisma.eventTicketType.updateMany({ where: { eventId: fixtures.events[0].id }, data: { capacity: 8, lowStockPercent: 0 } });
  assert.equal((await card())?.fewLeft, undefined, "0 switches it off");
  // 8 of 10 taken leaves 2, inside the 20 percent.
  await prisma.eventTicketType.updateMany({ where: { eventId: fixtures.events[0].id }, data: { capacity: 10, lowStockPercent: 20 } });
  const type = await prisma.eventTicketType.findFirstOrThrow({ where: { eventId: fixtures.events[0].id } });
  const hold = await prisma.eventTicketReservation.create({ data: { eventId: fixtures.events[0].id, eventTicketTypeId: type.id, userId: fixtures.people[0].id, attendeeName: "A", attendeeEmail: "a@example.com", quantity: 8, unitPrice: 199, status: "ACTIVE", expiresAt: new Date(Date.now() + 600_000) } });
  assert.equal((await card())?.fewLeft, 2);
  await prisma.eventTicketReservation.delete({ where: { id: hold.id } });
});

test("home: the date filter also finds events saved without an end date", async () => {
  const event = fixtures.events[6];
  await prisma.event.update({ where: { id: event.id }, data: { endDate: null } });
  const day = event.startDate!.toISOString().slice(0, 10);
  const list = await (await fetch(`${baseUrl}/api/public/events?city=${city}&dateFrom=${day}&dateTo=${day}`)).json() as { events: Array<{ title: string }> };
  assert.deepEqual(list.events.map((e) => e.title), ["Seven"]);
});

test("events list: category tiles count one city's coming events", async () => {
  const body = (await (await fetch(`${baseUrl}/api/public/event-category-counts?city=${city.toUpperCase()}`)).json()) as { categories: Array<{ id: string; name: string; count: number }> };
  assert.deepEqual(body.categories.map((c) => [c.name, c.count]), [[category, 7]]);
  const list = (await (await fetch(`${baseUrl}/api/public/events?city=${city}&categoryId=${body.categories[0].id}`)).json()) as { total: number };
  assert.equal(list.total, 7);
  const elsewhere = (await (await fetch(`${baseUrl}/api/public/event-category-counts?city=Nowhere${ts}`)).json()) as { categories: unknown[] };
  assert.deepEqual(elsewhere.categories, []);
});

test("organizer page: an event stays under Upcoming through its last day in India, with its price, and moves to Past by itself", async () => {
  await prisma.organizer.update({ where: { slug: `home-org-${ts}` }, data: { publicProfileEnabled: true } });
  const list = async (type: string) => ((await (await fetch(`${baseUrl}/api/public/organizers/home-org-${ts}/events?type=${type}`)).json()) as { events: Array<{ id: string; title: string; ticketSummary: { minPrice: number } | null }> }).events;
  const one = (await list("upcoming")).find((e) => e.title === "One");
  assert.equal(one?.ticketSummary?.minPrice, 199);
  const today = indiaToday();
  await prisma.event.update({ where: { id: one!.id }, data: { startDate: today, endDate: today } });
  assert.ok((await list("upcoming")).some((e) => e.title === "One"), "on today");
  assert.equal((await list("past")).filter((e) => e.title.startsWith("Past")).length, 3, "over, though nobody marked them completed");
});

test("events list: same-day events come earliest start first and never repeat across pages", async () => {
  const day = new Date(indiaToday().getTime() + 40 * 86_400_000);
  const organizer = await prisma.organizer.findUniqueOrThrow({ where: { slug: `home-org-${ts}` }, select: { id: true } });
  const city = `Paging${ts}`;
  await prisma.event.createMany({ data: ["18:00", "09:30", null, "12:00", "12:00"].map((startTime, i) => ({ organizerId: organizer.id, ownerId: fixtures.people[0].id, title: `Paged ${i} ${ts}`, eventType: "OTHER" as const, status: "PUBLISHED" as const, visibility: "public" as const, city, startDate: day, endDate: day, startTime })) });
  const seen: Array<{ id: string; startTime: string | null }> = [];
  for (const page of [1, 2, 3]) seen.push(...((await (await fetch(`${baseUrl}/api/public/events?city=${city}&limit=2&page=${page}`)).json()) as { events: typeof seen }).events);
  assert.equal(new Set(seen.map((e) => e.id)).size, 5);
  assert.deepEqual(seen.map((e) => e.startTime), ["09:30", "12:00", "12:00", "18:00", null]);
});
