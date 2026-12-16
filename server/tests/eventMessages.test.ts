import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { findLink } from "../src/lib/eventMessages";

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
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE event_type = 'EVENT_ORGANIZER_MESSAGE' AND payload->>'eventId' = ANY(${eventIds}::text[]))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE event_type = 'EVENT_ORGANIZER_MESSAGE' AND payload->>'eventId' = ANY(${eventIds}::text[])`;
    await prisma.eventOrganizerMessage.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventMessages cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `evmsg:${Math.random()}` });

async function visitor(label: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `evmsg-signup:${label}:${ts}` },
    body: JSON.stringify({ email: `evmsg-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Msg ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id, email: `evmsg-${label}-${ts}@example.com` };
}

async function publishedEvent(token: string, label: string, status: "PUBLISHED" | "DRAFT" = "PUBLISHED") {
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Msg ${label} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const { event } = await created.json() as { event: { id: string } };
  eventIds.push(event.id);
  await prisma.event.update({ where: { id: event.id }, data: { status } });
  return event.id;
}

const send = (token: string, eventId: string, subject = "Gate change", message = "Please use gate 2 tomorrow.") =>
  fetch(`${baseUrl}/api/event-messages`, { method: "POST", headers: auth(token), body: JSON.stringify({ eventId, subject, message }) });

test("link detection catches urls and bare domains but not ordinary words", () => {
  assert.equal(findLink("see https://x.example/pay"), true);
  assert.equal(findLink("visit www.example.com"), true);
  assert.equal(findLink("pay at shop.in now"), true);
  assert.equal(findLink("Doors open at 9.30 am, gate 2."), false);
  assert.equal(findLink("see bit.ly/x for details"), true, "a short-link domain outside the common list");
  assert.equal(findLink("pay at evil.shop"), true);
  assert.equal(findLink("Doors open 9.30am. Bring ID, e.g. a licence."), false);
});

test("an organizer messages the people attached to their event, within the limits", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "evmsg-org", ts);
  organizerIds.push(organizer.organizerId);
  const eventId = await publishedEvent(organizer.token, "main");
  const a = await visitor("a");
  const b = await visitor("b");
  await prisma.eventRegistration.createMany({
    data: [
      { eventId, userId: a.userId, fullName: "A", email: a.email, status: "CONFIRMED" },
      { eventId, userId: b.userId, fullName: "B", email: b.email, status: "PENDING" },
    ],
  });

  const info = await fetch(`${baseUrl}/api/event-messages?eventId=${eventId}`, { headers: auth(organizer.token) });
  assert.equal(info.status, 200);
  const infoBody = await info.json() as { audienceSize: number; remainingToday: number };
  assert.equal(infoBody.audienceSize, 1, "only the confirmed registration counts");
  assert.equal(infoBody.remainingToday, 3);

  assert.equal((await send(organizer.token, eventId, "Gate", "Details at https://evil.example")).status, 400, "links are refused");

  const ok = await send(organizer.token, eventId);
  assert.equal(ok.status, 201, await ok.clone().text());
  const intents = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM notification_intents WHERE event_type = 'EVENT_ORGANIZER_MESSAGE' AND payload->>'eventId' = ${eventId}`;
  assert.equal(intents.length, 1);
  assert.equal(await prisma.auditLog.count({ where: { action: "event.message_sent", entityId: eventId } }), 1);

  assert.equal((await send(organizer.token, eventId)).status, 201);
  assert.equal((await send(organizer.token, eventId)).status, 201);
  assert.equal((await send(organizer.token, eventId)).status, 429, "fourth message in 24 hours is refused");
});

test("messages are refused for a draft event, an empty audience, another organizer and a visitor", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "evmsg-org2", ts);
  organizerIds.push(organizer.organizerId);
  const other = await bootstrapOrganizer(baseUrl, "evmsg-org3", ts);
  organizerIds.push(other.organizerId);
  const draftId = await publishedEvent(organizer.token, "draft", "DRAFT");
  const emptyId = await publishedEvent(organizer.token, "empty");

  assert.equal((await send(organizer.token, draftId)).status, 409);
  assert.equal((await send(organizer.token, emptyId)).status, 409);
  assert.equal((await send(other.token, emptyId)).status, 404, "another organizer cannot message this event's people");
  const v = await visitor("c");
  assert.notEqual((await send(v.token, emptyId)).status, 201);
  const anon = await fetch(`${baseUrl}/api/event-messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(anon.status, 401);
});

test("a held event cannot message its attendees, and simultaneous sends cannot beat the daily limit", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "evmsg-org4", ts);
  organizerIds.push(organizer.organizerId);
  const held = await publishedEvent(organizer.token, "held");
  const racing = await publishedEvent(organizer.token, "race");
  const a = await visitor("held-a");
  await prisma.eventRegistration.createMany({
    data: [held, racing].map((eventId) => ({ eventId, userId: a.userId, fullName: "A", email: a.email, status: "CONFIRMED" as const })),
  });

  await prisma.event.update({ where: { id: held }, data: { status: "PAUSED", moderationHeldAt: new Date() } });
  assert.equal((await send(organizer.token, held)).status, 409, "a moderation hold stops messages");
  await prisma.event.update({ where: { id: held }, data: { moderationHeldAt: null } });
  assert.equal((await send(organizer.token, held)).status, 201, "a paused event without a hold can still send");

  const results = await Promise.all(Array.from({ length: 6 }, () => send(organizer.token, racing)));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 201, 201, 429, 429, 429], "exactly the daily limit gets through");
});
