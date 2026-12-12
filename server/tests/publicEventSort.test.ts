import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { sortByPopularity, sortByPrice } from "../src/lib/publicEventSort";
import { startTestServer } from "./helpers/testServer";

// Events page: sort by the card's "From" price and by popularity.
const ts = Date.now();
const day = 86400000;
let baseUrl: string;
let stop: () => Promise<void>;
const eventIds: string[] = [];
const exhibitionIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.exhibition.deleteMany({ where: { id: { in: exhibitionIds } } });
  } finally {
    await stop();
  }
});

async function owner() {
  const user = await prisma.user.findFirstOrThrow({ where: { email: "org1.owner@eventpass.test" }, select: { id: true } });
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: user.id }, select: { organizerId: true } });
  return { ownerId: user.id, organizerId: membership.organizerId };
}

async function publishedEvent(city: string, label: string, startInDays: number, opts: { ticketing?: boolean; tickets?: Array<{ price: number; capacity: number }>; exhibitionId?: string } = {}) {
  const { ownerId, organizerId } = await owner();
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId, title: `Sort ${label} ${ts}`, eventType: opts.exhibitionId ? "EXHIBITION" : "CONFERENCE",
      status: "PUBLISHED", visibility: "public", startDate: new Date(Date.now() + startInDays * day), endDate: new Date(Date.now() + (startInDays + 1) * day),
      city, venue: "Hall",
      ...(opts.ticketing ? { moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] } } : {}),
      ...(opts.tickets ? { ticketTypes: { create: opts.tickets.map((t, i) => ({ name: `T${i}`, price: t.price, capacity: t.capacity, status: "ACTIVE", sortOrder: i })) } } : {}),
      ...(opts.exhibitionId ? { exhibition: { connect: { id: opts.exhibitionId } } } : {}),
    },
    select: { id: true },
  });
  eventIds.push(event.id);
  return event.id;
}

async function list(query: string) {
  const res = await fetch(`${baseUrl}/api/public/events?${query}`);
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as { events: Array<{ id: string }>; total: number };
}

test("price order: cheapest on sale first, then sold out, then no price; ties by date", () => {
  const at = (d: number) => new Date(Date.UTC(2027, 0, d));
  const items = [
    { id: "none", startDate: at(1), ticketSummary: null },
    { id: "soldout", startDate: at(1), ticketSummary: { minPrice: 10, soldOut: true } },
    { id: "500-late", startDate: at(9), ticketSummary: { minPrice: 500, soldOut: false } },
    { id: "500-early", startDate: at(2), ticketSummary: { minPrice: 500, soldOut: false } },
    { id: "free", startDate: at(5), ticketSummary: { minPrice: 0, soldOut: false } },
    { id: "2000", startDate: at(3), ticketSummary: { minPrice: 2000, soldOut: false } },
  ];
  assert.deepEqual(sortByPrice(items, "low", "upcoming").map((i) => i.id), ["free", "500-early", "500-late", "2000", "soldout", "none"]);
  assert.deepEqual(sortByPrice(items, "high", "upcoming").map((i) => i.id), ["2000", "500-early", "500-late", "free", "soldout", "none"]);
  // Past events break ties most recent first, like the past list itself.
  assert.deepEqual(sortByPrice(items, "low", "past").map((i) => i.id), ["free", "500-late", "500-early", "2000", "soldout", "none"]);
});

test("popularity order: most people first, ties by date", () => {
  const at = (d: number) => new Date(Date.UTC(2027, 0, d));
  const items = [
    { id: "quiet", startDate: at(1), popularity: 0 },
    { id: "busy", startDate: at(8), popularity: 12 },
    { id: "some-late", startDate: at(6), popularity: 3 },
    { id: "some-early", startDate: at(4), popularity: 3 },
  ];
  assert.deepEqual(sortByPopularity(items, "upcoming").map((i) => i.id), ["busy", "some-early", "some-late", "quiet"]);
});

test("GET /public/events sorts by the card price in both directions and pages after sorting", async () => {
  const city = `PriceSortCity${ts}`;
  const cheap = await publishedEvent(city, "cheap", 20, { ticketing: true, tickets: [{ price: 300, capacity: 5 }] });
  // The 100 tier is gone, so the card says "From ₹1500" and the event sorts by 1500.
  const mid = await publishedEvent(city, "mid", 10, { ticketing: true, tickets: [{ price: 100, capacity: 0 }, { price: 1500, capacity: 5 }] });
  const dear = await publishedEvent(city, "dear", 30, { ticketing: true, tickets: [{ price: 4000, capacity: 5 }] });
  const free = await publishedEvent(city, "free", 40, { ticketing: true, tickets: [{ price: 0, capacity: 5 }] });
  const soldOut = await publishedEvent(city, "soldout", 5, { ticketing: true, tickets: [{ price: 50, capacity: 0 }] });
  const noPrice = await publishedEvent(city, "noprice", 1);

  const low = await list(`city=${city}&sort=price-low&limit=50`);
  assert.deepEqual(low.events.map((e) => e.id), [free, cheap, mid, dear, soldOut, noPrice]);
  assert.equal(low.total, 6);

  const high = await list(`city=${city}&sort=price-high&limit=50`);
  assert.deepEqual(high.events.map((e) => e.id), [dear, mid, cheap, free, soldOut, noPrice]);

  // Page 2 continues the sorted order instead of sorting each page on its own.
  const page2 = await list(`city=${city}&sort=price-low&limit=2&page=2`);
  assert.deepEqual(page2.events.map((e) => e.id), [mid, dear]);
  assert.equal(page2.total, 6);
});

test("GET /public/events sorts by popularity: saves plus confirmed registrations", async () => {
  const city = `PopularSortCity${ts}`;
  const { ownerId, organizerId } = await owner();
  const exhibition = await prisma.exhibition.create({ data: { ownerId, organizerId, name: `Popular sort ${ts}`, status: "live", visibility: "public" } });
  exhibitionIds.push(exhibition.id);
  const saved = await publishedEvent(city, "saved", 30, { exhibitionId: exhibition.id });
  const registered = await publishedEvent(city, "registered", 20);
  const quiet = await publishedEvent(city, "quiet", 10);

  const users = await prisma.user.findMany({ take: 3, select: { id: true } });
  await prisma.savedExhibition.createMany({ data: users.slice(0, 2).map((u) => ({ userId: u.id, exhibitionId: exhibition.id })) });
  await prisma.eventRegistration.createMany({
    data: [
      { eventId: registered, fullName: "A", email: `a${ts}@example.test`, status: "CONFIRMED" },
      { eventId: registered, fullName: "B", email: `b${ts}@example.test`, status: "CONFIRMED" },
      { eventId: registered, fullName: "C", email: `c${ts}@example.test`, status: "CONFIRMED" },
      // Not counted: pending and cancelled registrations.
      { eventId: quiet, fullName: "D", email: `d${ts}@example.test`, status: "PENDING" },
      { eventId: quiet, fullName: "E", email: `e${ts}@example.test`, status: "CANCELLED" },
    ],
  });

  const body = await list(`city=${city}&sort=popular&limit=50`);
  assert.deepEqual(body.events.map((e) => e.id), [registered, saved, quiet]);
});

test("GET /public/events rejects an unknown sort", async () => {
  const res = await fetch(`${baseUrl}/api/public/events?sort=cheapest`);
  assert.equal(res.status, 400);
});
