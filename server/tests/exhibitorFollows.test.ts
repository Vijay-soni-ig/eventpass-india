import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { runExhibitorFollowerTick } from "../src/lib/exhibitorFollowers";
import { getNotificationEvent } from "../src/lib/notificationEventRegistry";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
let businessId = "";

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => {
  await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE payload->>'exhibitorBusinessId' = ${businessId})`;
  await prisma.$executeRaw`DELETE FROM notification_intents WHERE payload->>'exhibitorBusinessId' = ${businessId}`;
  await cleanupOrganizers(organizerIds);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await stop();
  await prisma.$disconnect();
});

test("follow an exhibitor: listed ones only, counted once, and followers hear once about each expo", async () => {
  const org = await bootstrapOrganizer(baseUrl, "exfollow", ts);
  organizerIds.push(org.organizerId);
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } })).eventId!;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED", visibility: "public", startDate: day(20), endDate: day(22) } });
  const ex = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "exfollow-ex", ts);
  await prisma.event.update({ where: { id: eventId }, data: { status: "DRAFT" } });
  const business = await prisma.exhibitorBusiness.update({ where: { ownerId: ex.userId }, data: { kycWorkflowStatus: "verified", directoryListed: false } });
  businessId = business.id;
  const fan = await signupUser(baseUrl, `exfollow-fan-${ts}@example.com`, "Fan", "visitor");
  userIds.push(fan.userId, ex.userId);
  const headers = { Authorization: `Bearer ${fan.token}` };
  const call = (method = "GET", path = business.id) => fetch(`${baseUrl}/api/exhibitor-follows/${path}`, { method, headers });
  const tick = () => runExhibitorFollowerTick(new Date(), { force: true, businessId });

  assert.equal((await fetch(`${baseUrl}/api/exhibitor-follows/${business.id}`, { method: "POST" })).status, 401);
  assert.equal((await call("POST")).status, 404, "a business that is not listed cannot be followed, or found this way");
  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { directoryListed: true } });
  assert.deepEqual(await (await call("POST")).json(), { following: true, followerCount: 1 });
  assert.deepEqual(await (await call("POST")).json(), { following: true, followerCount: 1 }, "a double tap counts once");
  const mine = (await (await call("GET", "mine")).json()) as { exhibitors: Array<Record<string, unknown>> };
  assert.deepEqual(mine.exhibitors.map((row) => [row.id, row.followerCount]), [[business.id, 1]]);
  const page = await (await fetch(`${baseUrl}/api/public/exhibitor-directory/${business.id}`)).text();
  assert.ok(page.includes('"followerCount":1') && !page.includes(fan.userId), "how many, never who");

  assert.equal(await tick(), 0, "an application is not news");
  await prisma.exhibitionExhibitor.update({ where: { id: ex.participationId }, data: { status: "confirmed", confirmedAt: new Date() } });
  assert.equal(await tick(), 0, "nothing about an expo people cannot open yet");
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  assert.equal(await tick(), 1);
  assert.equal(await tick(), 0, "told once");
  await prisma.exhibitionExhibitor.update({ where: { id: ex.participationId }, data: { confirmedAt: new Date() } });
  assert.equal(await tick(), 0, "and not again when the place is confirmed again");

  const [intent] = await prisma.$queryRaw<Array<{ entity_id: string; payload: Record<string, unknown> }>>`SELECT entity_id, payload FROM notification_intents WHERE payload->>'exhibitorBusinessId' = ${business.id}`;
  assert.match(String(intent.payload.title), / will be at /);
  assert.equal(intent.payload.actionUrl, `/event/${eventId}`);
  const definition = getNotificationEvent("EXHIBITOR_JOINS_EVENT")!;
  assert.deepEqual((await definition.resolveRecipients(intent.payload, intent.entity_id)).map((r) => r.userId), [fan.userId]);

  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { directoryListed: false } });
  assert.deepEqual(((await (await call("GET", "mine")).json()) as { exhibitors: unknown[] }).exhibitors, []);
  assert.deepEqual(await (await call("DELETE")).json(), { following: false, followerCount: 0 }, "stopping always works");
});

test("an old booking is not news to somebody who follows later", async () => {
  await prisma.$executeRaw`DELETE FROM notification_intents WHERE payload->>'exhibitorBusinessId' = ${businessId}`;
  await prisma.exhibitorBusiness.update({ where: { id: businessId }, data: { directoryListed: true } });
  await prisma.exhibitorFollow.create({ data: { exhibitorBusinessId: businessId, userId: userIds[0] } });
  await prisma.exhibitionExhibitor.updateMany({ where: { exhibitorBusinessId: businessId }, data: { confirmedAt: new Date(Date.now() - 8 * 86_400_000) } });
  assert.equal(await runExhibitorFollowerTick(new Date(), { force: true, businessId }), 0);
});
