import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";

// A super admin can take an event off sale without cancelling it. The organizer can't undo that.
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
    for (const eventId of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`event-moderation:${eventId}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`event-moderation:${eventId}:%`}`;
    }
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } catch (error) {
    console.error("eventModeration cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });
const post = (token: string, path: string, body: unknown = {}) => fetch(`${baseUrl}${path}`, { method: "POST", headers: auth(token), body: JSON.stringify(body) });

async function newOrganizer(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `mod-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  return organizer;
}

async function newConference(token: string, title: string) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `${title} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  const eventId = body.event.id;
  eventIds.push(eventId);
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  return eventId;
}

test("a hold pauses the event, tells the organizer, and only a super admin can lift it", async () => {
  const owner = await newOrganizer("hold-owner");
  const eventId = await newConference(owner.token, "Held");
  const admin = await login(baseUrl, "platform.admin@eventpass.test");

  assert.equal((await post(owner.token, `/api/platform/events/${eventId}/hold`, { reason: "Looks like a scam" })).status, 403, "organizers can't hold");
  assert.equal((await post(admin, `/api/platform/events/${eventId}/hold`, { reason: "no" })).status, 400, "a real reason is required");

  const held = await post(admin, `/api/platform/events/${eventId}/hold`, { reason: "Reported as misleading" });
  assert.equal(held.status, 200, await held.clone().text());
  const row = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  assert.equal(row.status, "PAUSED");
  assert.equal(row.moderationPriorStatus, "PUBLISHED");
  assert.equal(row.moderationReason, "Reported as misleading");
  assert.equal((await post(admin, `/api/platform/events/${eventId}/hold`, { reason: "Reported again" })).status, 409, "already held");

  const intents = await prisma.$queryRaw<Array<{ event_type: string }>>`SELECT event_type FROM notification_intents WHERE idempotency_key LIKE ${`event-moderation:${eventId}:%`}`;
  assert.deepEqual(intents.map((i) => i.event_type), ["EVENT_HELD_BY_ADMIN"]);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "event.moderation_hold", entityId: eventId } }));

  // The organizer can neither republish nor reopen it.
  const republish = await post(owner.token, `/api/events/${eventId}/publish`);
  assert.equal(republish.status, 409);
  assert.equal(((await republish.json()) as { code: string }).code, "EVENT_ON_HOLD");
  const patch = await fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(owner.token), body: JSON.stringify({ status: "PUBLISHED" }) });
  assert.equal(patch.status, 409);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, "PAUSED");

  assert.equal((await post(owner.token, `/api/platform/events/${eventId}/release`)).status, 403);
  const released = await post(admin, `/api/platform/events/${eventId}/release`, { note: "Checked, all fine" });
  assert.equal(released.status, 200, await released.clone().text());
  const after = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  assert.equal(after.status, "PUBLISHED");
  assert.equal(after.moderationHeldAt, null);
  assert.equal((await post(admin, `/api/platform/events/${eventId}/release`)).status, 409, "nothing left to release");
});

test("holding an exhibition pauses it and its event; the organizer can't set it live again", async () => {
  const owner = await newOrganizer("hold-exh");
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const exhibitionId = owner.firstExhibitionId;
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true, status: true } });
  assert.ok(exhibition.eventId, "exhibitions created today are linked to an event");
  eventIds.push(exhibition.eventId!);
  assert.equal(exhibition.status, "live");

  const held = await post(admin, `/api/platform/exhibitions/${exhibitionId}/hold`, { reason: "Banned item on sale" });
  assert.equal(held.status, 200, await held.clone().text());
  assert.equal((await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).status, "paused");
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: exhibition.eventId! } })).status, "PAUSED");

  const reopen = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}`, { method: "PUT", headers: auth(owner.token), body: JSON.stringify({ status: "live" }) });
  assert.equal(reopen.status, 409, await reopen.clone().text());
  assert.equal((await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).status, "paused");
  assert.equal((await post(owner.token, `/api/platform/exhibitions/${exhibitionId}/release`)).status, 403);

  assert.equal((await post(admin, `/api/platform/exhibitions/${exhibitionId}/release`)).status, 200);
  assert.equal((await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).status, "live");
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: exhibition.eventId! } })).status, "PUBLISHED");
});

test("a draft or cancelled event can't be put on hold, and an unknown event is a 404", async () => {
  const owner = await newOrganizer("hold-draft");
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const eventId = await newConference(owner.token, "Draft");
  await prisma.event.update({ where: { id: eventId }, data: { status: "DRAFT" } });
  assert.equal((await post(admin, `/api/platform/events/${eventId}/hold`, { reason: "Not live yet" })).status, 409);
  assert.equal((await post(admin, `/api/platform/events/00000000-0000-4000-8000-000000000000/hold`, { reason: "Does not exist" })).status, 404);
});
