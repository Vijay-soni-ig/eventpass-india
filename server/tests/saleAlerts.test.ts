import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { runSaleAlertTick } from "../src/lib/saleAlerts";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/** "Notify me when sales open": only while a sale date is ahead, one email each once tickets go on sale. */
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE 'sales-open:%' AND entity_id = ANY(${eventIds}::text[]))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE 'sales-open:%' AND entity_id = ANY(${eventIds}::text[])`;
    await prisma.eventSaleAlert.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("saleAlerts cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `sale-alerts:${Math.random()}` });

async function visitor(label: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `sale-alerts-signup:${label}:${ts}` },
    body: JSON.stringify({ email: `sale-alerts-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Sale alerts ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id };
}

async function publishedEvent(token: string, label: string) {
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Sale alerts ${label} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-06-01", endDate: "2027-06-02" }),
  });
  const { event } = await created.json() as { event: { id: string } };
  eventIds.push(event.id);
  await prisma.event.update({ where: { id: event.id }, data: { status: "PUBLISHED" } });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: event.id, moduleType: "TICKETING" } },
    create: { eventId: event.id, moduleType: "TICKETING", enabled: true },
    update: { enabled: true },
  });
  return event.id;
}

const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60_000);
const intentsFor = (eventId: string, userId: string) =>
  prisma.$queryRaw<{ id: string; payload: { priceFrom: string } }[]>`SELECT id, payload FROM notification_intents WHERE idempotency_key LIKE 'sales-open:%' AND entity_id = ${eventId} AND payload->>'userId' = ${userId}`;

test("sale alerts: only while sales are ahead, told once each when tickets go on sale", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "sale-alerts-org", ts);
  organizerIds.push(organizer.organizerId);
  const eventId = await publishedEvent(organizer.token, "main");
  const type = await prisma.eventTicketType.create({ data: { eventId, name: "General", capacity: 100, maxPerOrder: 4, price: 499, status: "ACTIVE", saleStartsAt: inDays(2) } });

  const first = await visitor("first");
  const second = await visitor("second");
  const join = (token: string, id = eventId) => fetch(`${baseUrl}/api/event-sale-alerts`, { method: "POST", headers: auth(token), body: JSON.stringify({ eventId: id }) });
  const isOn = async (token: string) => ((await (await fetch(`${baseUrl}/api/event-sale-alerts/${eventId}`, { headers: auth(token) })).json()) as { on: boolean }).on;
  const waiting = async (token: string) => fetch(`${baseUrl}/api/organizer/event-tickets/sale-alerts?eventId=${eventId}`, { headers: auth(token) });

  // Signed in only.
  assert.equal((await fetch(`${baseUrl}/api/event-sale-alerts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId }) })).status, 401);

  assert.equal((await join(first.token)).status, 201);
  assert.equal((await join(first.token)).status, 201); // asking twice is harmless
  assert.equal((await join(second.token)).status, 201);
  assert.equal(await isOn(first.token), true);
  assert.equal(await prisma.eventSaleAlert.count({ where: { eventId } }), 2);

  // The organizer sees the demand; a visitor can't.
  const count = await waiting(organizer.token);
  assert.equal(count.status, 200);
  assert.equal(((await count.json()) as { waiting: number }).waiting, 2);
  assert.notEqual((await waiting(first.token)).status, 200);

  // Sales are still ahead: nobody is told, even when the organizer moves the date.
  await runSaleAlertTick();
  await prisma.eventTicketType.update({ where: { id: type.id }, data: { saleStartsAt: inDays(5) } });
  await runSaleAlertTick();
  assert.equal((await intentsFor(eventId, first.userId)).length, 0);

  // Turning it off is private to the person.
  assert.equal((await fetch(`${baseUrl}/api/event-sale-alerts/${eventId}`, { method: "DELETE", headers: auth(second.token) })).status, 204);
  assert.equal(await isOn(second.token), false);
  assert.equal(await isOn(first.token), true);

  // Sales open. Two workers at once still tell each person exactly once.
  await prisma.eventTicketType.update({ where: { id: type.id }, data: { saleStartsAt: new Date(Date.now() - 60_000) } });
  await Promise.all([runSaleAlertTick(), runSaleAlertTick()]);
  await runSaleAlertTick();
  const told = await intentsFor(eventId, first.userId);
  assert.equal(told.length, 1);
  assert.equal(told[0].payload.priceFrom, "Tickets from ₹499");
  assert.equal((await intentsFor(eventId, second.userId)).length, 0);
  assert.equal(await isOn(first.token), false);
  assert.equal(((await (await waiting(organizer.token)).json()) as { waiting: number }).waiting, 0);

  // Once tickets are on sale there is nothing to wait for.
  const late = await join(second.token);
  assert.equal(late.status, 409);
  assert.match(((await late.json()) as { error: string }).error, /already on sale/);

  // No sale date at all, or no such event.
  const noDate = await publishedEvent(organizer.token, "no-date");
  assert.equal((await join(first.token, noDate)).status, 409);
  assert.equal((await join(first.token, "00000000-0000-4000-8000-000000000000")).status, 404);
});

test("sale alerts: a cancelled event drops its waiting list without emailing", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "sale-alerts-cancel", ts);
  organizerIds.push(organizer.organizerId);
  const eventId = await publishedEvent(organizer.token, "cancelled");
  await prisma.eventTicketType.create({ data: { eventId, name: "General", capacity: 50, maxPerOrder: 2, price: 0, status: "ACTIVE", saleStartsAt: inDays(3) } });
  const fan = await visitor("fan");
  assert.equal((await fetch(`${baseUrl}/api/event-sale-alerts`, { method: "POST", headers: auth(fan.token), body: JSON.stringify({ eventId }) })).status, 201);

  await prisma.event.update({ where: { id: eventId }, data: { status: "CANCELLED" } });
  await runSaleAlertTick();
  assert.equal(await prisma.eventSaleAlert.count({ where: { eventId } }), 0);
  assert.equal((await intentsFor(eventId, fan.userId)).length, 0);
});

test("sale alerts: an exhibition's organizer sees the waiting count too", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "sale-alerts-expo", ts);
  organizerIds.push(organizer.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: organizer.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId, "the exhibition has its event");
  const eventId = exhibition.eventId;
  const fan = await visitor("expo-fan");
  await prisma.eventSaleAlert.create({ data: { eventId, userId: fan.userId } });
  try {
    const res = await fetch(`${baseUrl}/api/organizer/event-tickets/sale-alerts?eventId=${eventId}`, { headers: auth(organizer.token) });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { waiting: number }).waiting, 1);
    assert.notEqual((await fetch(`${baseUrl}/api/organizer/event-tickets/sale-alerts?eventId=${eventId}`, { headers: auth(fan.token) })).status, 200);
  } finally {
    await prisma.eventSaleAlert.deleteMany({ where: { eventId } });
  }
});
