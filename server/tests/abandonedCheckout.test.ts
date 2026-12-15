import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { runAbandonedCheckoutTick } from "../src/lib/abandonedCheckout";

/** "You left tickets behind": once per person and event, never for buyers, held or over events. */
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
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE 'abandoned-checkout:%' AND entity_id = ANY(${eventIds}::text[]))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE 'abandoned-checkout:%' AND entity_id = ANY(${eventIds}::text[])`;
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("abandonedCheckout cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function setup(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `ab-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(organizer.token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Abandoned ${label} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2037-03-01", endDate: "2037-03-02" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  const eventId = body.event.id;
  eventIds.push(eventId);
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  const type = await prisma.eventTicketType.create({ data: { eventId, name: "General", capacity: 100, maxPerOrder: 5, price: 500, status: "ACTIVE" } });
  const user = await prisma.user.create({ data: { email: `ab-${label}-${ts}@example.com`, passwordHash: "x", userType: "visitor", fullName: "Left Behind" } });
  userIds.push(user.id);
  return { eventId, typeId: type.id, userId: user.id };
}

const expiredHold = (s: { eventId: string; typeId: string; userId: string }, minutesAgo = 90, status: "EXPIRED" | "ACTIVE" = "EXPIRED") =>
  prisma.eventTicketReservation.create({
    data: { eventId: s.eventId, eventTicketTypeId: s.typeId, userId: s.userId, attendeeName: "Left Behind", attendeeEmail: "x@example.com", quantity: 1, unitPrice: 500, status, expiresAt: new Date(Date.now() - minutesAgo * 60_000) },
  });

const intents = (s: { eventId: string; userId: string }) =>
  prisma.$queryRaw<Array<{ event_type: string; payload: { userId: string } }>>`SELECT event_type, payload FROM notification_intents WHERE idempotency_key = ${`abandoned-checkout:${s.userId}:${s.eventId}`}`;

test("an unpaid expired hold gets one reminder, and ticking again sends nothing more", async () => {
  const s = await setup("once");
  await expiredHold(s);
  await runAbandonedCheckoutTick();
  const rows = await intents(s);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_type, "EVENT_CHECKOUT_REMINDER");
  assert.equal(rows[0].payload.userId, s.userId);
  await expiredHold(s, 120);
  await runAbandonedCheckoutTick();
  assert.equal((await intents(s)).length, 1, "one reminder per person and event");
});

test("no reminder yet, none after a day, none for someone holding or who bought", async () => {
  const fresh = await setup("fresh");
  await expiredHold(fresh, 5);
  const old = await setup("old");
  await expiredHold(old, 60 * 30);
  const holding = await setup("holding");
  await expiredHold(holding);
  await expiredHold(holding, 1, "ACTIVE");
  // Paying turns a hold into CONVERTED, so a buyer has one even after the old holds expired.
  const bought = await setup("bought");
  await expiredHold(bought);
  await prisma.eventTicketReservation.create({
    data: { eventId: bought.eventId, eventTicketTypeId: bought.typeId, userId: bought.userId, attendeeName: "B", attendeeEmail: "b@example.com", quantity: 1, unitPrice: 500, status: "CONVERTED", expiresAt: new Date(Date.now() - 80 * 60_000) },
  });
  await runAbandonedCheckoutTick();
  assert.equal((await intents(fresh)).length, 0, "give them time to finish");
  assert.equal((await intents(old)).length, 0, "too late to be useful");
  assert.equal((await intents(holding)).length, 0, "already trying again");
  assert.equal((await intents(bought)).length, 0, "already bought");
});

test("none for an event that is on hold, over, or no longer selling that ticket", async () => {
  const held = await setup("held");
  await expiredHold(held);
  await prisma.event.update({ where: { id: held.eventId }, data: { moderationHeldAt: new Date(), moderationReason: "test", status: "PAUSED" } });
  const over = await setup("over");
  await expiredHold(over);
  await prisma.event.update({ where: { id: over.eventId }, data: { startDate: new Date("2020-01-01"), endDate: new Date("2020-01-02") } });
  const off = await setup("off");
  await expiredHold(off);
  await prisma.eventTicketType.update({ where: { id: off.typeId }, data: { status: "INACTIVE" } });
  await runAbandonedCheckoutTick();
  for (const s of [held, over, off]) assert.equal((await intents(s)).length, 0);
});
