import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";
import { assertOrganizerNotSuspended, LedgerError } from "../src/lib/organizerLedger";

// Suspending an organizer must stop their events selling and their payouts; KYC needs a reason.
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
    for (const organizerId of organizerIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`organizer-suspension:${organizerId}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`organizer-suspension:${organizerId}:%`}`;
    }
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } catch (error) {
    console.error("platformOrganizerSuspension cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });
const patch = (token: string, path: string, body: unknown) => fetch(`${baseUrl}${path}`, { method: "PATCH", headers: auth(token), body: JSON.stringify(body) });

async function newConference(token: string, title: string) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `${title} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  eventIds.push(body.event.id);
  await prisma.event.update({ where: { id: body.event.id }, data: { status: "PUBLISHED" } });
  return body.event.id;
}

test("suspending an organizer holds their live events and reactivating releases only those", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "susp-owner", ts);
  organizerIds.push(owner.organizerId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const liveId = await newConference(owner.token, "Live");
  const heldBeforeId = await newConference(owner.token, "AlreadyHeld");
  const hold = await fetch(`${baseUrl}/api/platform/events/${heldBeforeId}/hold`, { method: "POST", headers: auth(admin), body: JSON.stringify({ reason: "Separate complaint" }) });
  assert.equal(hold.status, 200);

  assert.equal((await patch(admin, `/api/platform/organizers/${owner.organizerId}/suspend`, { suspended: true })).status, 400, "a reason is required");
  assert.equal((await patch(admin, `/api/platform/organizers/${owner.organizerId}/suspend`, { suspended: true, reason: "ok" })).status, 400, "a real reason is required");

  const suspended = await patch(admin, `/api/platform/organizers/${owner.organizerId}/suspend`, { suspended: true, reason: "Fake exhibitors reported" });
  assert.equal(suspended.status, 200, await suspended.clone().text());
  assert.ok(((await suspended.json()) as { eventsHeld: number }).eventsHeld >= 1);
  const live = await prisma.event.findUniqueOrThrow({ where: { id: liveId } });
  assert.equal(live.status, "PAUSED");
  assert.match(live.moderationReason ?? "", /^Organizer suspended: Fake exhibitors reported/);

  await assert.rejects(() => assertOrganizerNotSuspended(prisma, owner.organizerId), (e) => e instanceof LedgerError && e.code === "ORGANIZER_SUSPENDED");

  const back = await patch(admin, `/api/platform/organizers/${owner.organizerId}/suspend`, { suspended: false });
  assert.equal(back.status, 200);
  assert.ok(((await back.json()) as { eventsReleased: number }).eventsReleased >= 1);
  assert.equal(await prisma.event.count({ where: { organizerId: owner.organizerId, moderationReason: { startsWith: "Organizer suspended" } } }), 0);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: liveId } })).status, "PUBLISHED");
  const stillHeld = await prisma.event.findUniqueOrThrow({ where: { id: heldBeforeId } });
  assert.equal(stillHeld.status, "PAUSED", "an event held for another reason stays held");
  assert.equal(stillHeld.moderationReason, "Separate complaint");
  await assertOrganizerNotSuspended(prisma, owner.organizerId);

  const notices = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM notification_intents WHERE idempotency_key LIKE ${`organizer-suspension:${owner.organizerId}:ORGANIZER_%`}`;
  assert.equal(Number(notices[0].n), 2, "one notice on suspend and one on reactivate");
});

test("organizer KYC change needs a reason and records it", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "kyc-owner", ts);
  organizerIds.push(owner.organizerId);
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  assert.equal((await patch(admin, `/api/platform/organizers/${owner.organizerId}/kyc`, { verified: true })).status, 400);
  const ok = await patch(admin, `/api/platform/organizers/${owner.organizerId}/kyc`, { verified: true, reason: "PAN and GST matched" });
  assert.equal(ok.status, 200, await ok.clone().text());
  const log = await prisma.auditLog.findFirst({ where: { action: "platform.organizer_kyc_verified", entityId: owner.organizerId } });
  assert.equal((log?.metadata as { reason?: string })?.reason, "PAN and GST matched");
});
