import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Discovery cards show "Free", "From ₹X" or "Sold out" from ticketSummary (UX review P1 #3).
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await stop();
  }
});

async function publishedEvent(label: string, ticketing: boolean, tickets: Array<{ price: number; capacity: number; status?: "ACTIVE" | "INACTIVE"; saleEndsAt?: Date }>) {
  const owner = await prisma.user.findFirstOrThrow({ where: { email: "org1.owner@eventpass.test" }, select: { id: true } });
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: owner.id }, select: { organizerId: true } });
  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId, ownerId: owner.id, title: `Ticket summary ${label} ${ts}`, eventType: "CONFERENCE",
      status: "PUBLISHED", visibility: "public", startDate: new Date(Date.now() + 30 * 86400000), endDate: new Date(Date.now() + 31 * 86400000),
      city: `SummaryCity${ts}`, venue: "Hall",
      ...(ticketing ? { moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] } } : {}),
      ticketTypes: { create: tickets.map((t, i) => ({ name: `T${i}`, price: t.price, capacity: t.capacity, status: t.status ?? "ACTIVE", saleEndsAt: t.saleEndsAt ?? null, sortOrder: i })) },
    },
    select: { id: true },
  });
  eventIds.push(event.id);
  return event.id;
}

test("public discovery returns price and sold-out state from tickets that are on sale", async () => {
  const paid = await publishedEvent("paid", true, [
    { price: 2500, capacity: 10 },
    { price: 900, capacity: 0 }, // cheaper but gone: not the "from" price
    { price: 100, capacity: 10, status: "INACTIVE" }, // not on sale
    { price: 50, capacity: 10, saleEndsAt: new Date(Date.now() - 1000) }, // sale ended
  ]);
  const free = await publishedEvent("free", true, [{ price: 0, capacity: 5 }]);
  const soldOut = await publishedEvent("soldout", true, [{ price: 700, capacity: 0 }]);
  const noTicketing = await publishedEvent("noticketing", false, [{ price: 300, capacity: 5 }]);

  const res = await fetch(`${baseUrl}/api/public/events?city=SummaryCity${ts}&limit=50`);
  assert.equal(res.status, 200, await res.clone().text());
  const body = (await res.json()) as { events: Array<{ id: string; ticketSummary: unknown; moduleEnablements?: unknown }> };
  const byId = new Map(body.events.map((e) => [e.id, e]));

  assert.deepEqual(byId.get(paid)?.ticketSummary, { minPrice: 2500, maxPrice: 2500, soldOut: false, currency: "INR" });
  assert.deepEqual(byId.get(free)?.ticketSummary, { minPrice: 0, maxPrice: 0, soldOut: false, currency: "INR" });
  assert.deepEqual(byId.get(soldOut)?.ticketSummary, { minPrice: 700, maxPrice: 700, soldOut: true, currency: "INR" });
  // Ticketing module off: no price, even though ticket types exist.
  assert.equal(byId.get(noTicketing)?.ticketSummary, null);
  // Internal module data is not leaked on the public list.
  assert.equal(byId.get(paid)?.moduleEnablements, undefined);
});

test("public discovery can filter to exhibitions", async () => {
  const res = await fetch(`${baseUrl}/api/public/events?eventType=EXHIBITION&limit=50`);
  assert.equal(res.status, 200, await res.clone().text());
  const body = (await res.json()) as { events: Array<{ eventType: string }> };
  assert.ok(body.events.every((e) => e.eventType === "EXHIBITION"));
});

test("price=free keeps only events with a free ticket and ticketing on", async () => {
  const free = await publishedEvent("freefilter", true, [{ price: 0, capacity: 5 }, { price: 500, capacity: 5 }]);
  const paidOnly = await publishedEvent("paidfilter", true, [{ price: 500, capacity: 5 }]);
  const freeNoTicketing = await publishedEvent("freenoticketing", false, [{ price: 0, capacity: 5 }]);

  const res = await fetch(`${baseUrl}/api/public/events?city=SummaryCity${ts}&price=free&limit=50`);
  assert.equal(res.status, 200, await res.clone().text());
  const body = (await res.json()) as { events: Array<{ id: string }>; total: number };
  const ids = body.events.map((e) => e.id);
  assert.ok(ids.includes(free));
  assert.ok(!ids.includes(paidOnly));
  assert.ok(!ids.includes(freeNoTicketing));
  assert.equal(body.total, ids.length);

  const bad = await fetch(`${baseUrl}/api/public/events?price=cheap`);
  assert.equal(bad.status, 400);
});

test("discovery returns how many people saved a linked exhibition event", async () => {
  const owner = await prisma.user.findFirstOrThrow({ where: { email: "org1.owner@eventpass.test" }, select: { id: true } });
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: owner.id }, select: { organizerId: true } });
  const exhibition = await prisma.exhibition.create({
    data: { ownerId: owner.id, organizerId: membership.organizerId, name: `Saved count ${ts}`, status: "live", visibility: "public" },
  });
  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId, ownerId: owner.id, title: `Saved count event ${ts}`, eventType: "EXHIBITION",
      status: "PUBLISHED", visibility: "public", startDate: new Date(Date.now() + 30 * 86400000), endDate: new Date(Date.now() + 31 * 86400000),
      city: `SavedCity${ts}`, exhibition: { connect: { id: exhibition.id } },
    },
    select: { id: true },
  });
  eventIds.push(event.id);
  const users = await prisma.user.findMany({ take: 3, select: { id: true } });
  assert.equal(users.length, 3);
  try {
    await prisma.savedExhibition.createMany({ data: users.map((u) => ({ userId: u.id, exhibitionId: exhibition.id })) });
    const res = await fetch(`${baseUrl}/api/public/events?city=SavedCity${ts}&limit=50`);
    assert.equal(res.status, 200, await res.clone().text());
    const body = (await res.json()) as { events: Array<{ id: string; savedCount: number }> };
    assert.equal(body.events.find((e) => e.id === event.id)?.savedCount, 3);
  } finally {
    await prisma.exhibition.delete({ where: { id: exhibition.id } }); // cascades the saves
  }
});
