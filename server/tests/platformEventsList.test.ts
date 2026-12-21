import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";

// The admin events list covers standalone events (no exhibition) and can filter by type, status and hold.
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});
after(async () => {
  try {
    for (const id of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`event-moderation:${id}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`event-moderation:${id}:%`}`;
    }
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } catch (error) {
    console.error("platformEventsList cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

test("admin events list shows a standalone conference, filters work, and organizers can't use it", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "evlist", ts);
  organizerIds.push(owner.organizerId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const created = await fetch(`${baseUrl}/api/events`, { method: "POST", headers: auth(owner.token), body: JSON.stringify({ eventType: "CONFERENCE", title: `ListConf ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }) });
  const body = await created.json() as { event: { id: string } };
  eventIds.push(body.event.id);
  await prisma.event.update({ where: { id: body.event.id }, data: { status: "PUBLISHED" } });

  assert.equal((await fetch(`${baseUrl}/api/platform/events`, { headers: auth(owner.token) })).status, 403);
  const list = await (await fetch(`${baseUrl}/api/platform/events?search=ListConf ${ts}&type=CONFERENCE`, { headers: auth(admin) })).json() as { total: number; events: Array<{ id: string; exhibitionId: string | null; held: boolean; organizerId: string }> };
  assert.equal(list.total, 1);
  assert.equal(list.events[0].id, body.event.id);
  assert.equal(list.events[0].exhibitionId, null, "a standalone event, invisible to the exhibitions screen");
  assert.equal(list.events[0].organizerId, owner.organizerId);

  assert.equal((await fetch(`${baseUrl}/api/platform/events?search=ListConf ${ts}&type=WORKSHOP`, { headers: auth(admin) }).then((r) => r.json()) as { total: number }).total, 0);
  await fetch(`${baseUrl}/api/platform/events/${body.event.id}/hold`, { method: "POST", headers: auth(admin), body: JSON.stringify({ reason: "Checking a complaint" }) });
  const held = await (await fetch(`${baseUrl}/api/platform/events?held=true&search=ListConf ${ts}`, { headers: auth(admin) })).json() as { events: Array<{ held: boolean }> };
  assert.equal(held.events.length, 1);
  assert.equal(held.events[0].held, true);
  assert.equal((await fetch(`${baseUrl}/api/platform/events?status=BOGUS`, { headers: auth(admin) })).status, 400);
});
