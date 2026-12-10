import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
const campaignIds: string[] = [];
let eventId: string;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    for (const id of campaignIds) {
      const intents = await prisma.$queryRaw<Array<{ intent_id: string | null }>>`SELECT intent_id FROM whatsapp_campaign_recipients WHERE campaign_id = ${id}::uuid`;
      await prisma.$executeRaw`DELETE FROM whatsapp_campaign_recipients WHERE campaign_id = ${id}::uuid`;
      const intentIds = intents.map((row) => row.intent_id).filter((value): value is string => Boolean(value));
      if (intentIds.length) await prisma.notificationIntent.deleteMany({ where: { id: { in: intentIds } } });
      await prisma.$executeRaw`DELETE FROM whatsapp_campaigns WHERE id = ${id}::uuid`;
    }
    if (eventId) await prisma.eventRegistration.deleteMany({ where: { eventId } });
    await prisma.whatsAppConsent.deleteMany({ where: { userId: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("whatsapp audience cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const auth = (token: string, init: RequestInit = {}) => ({ ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });

test("organizers see how many people a campaign reaches, only opted-in people are queued, and delivery is counted", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "wa-audience-owner", ts);
  const other = await bootstrapOrganizer(baseUrl, "wa-audience-other", ts);
  organizerIds.push(owner.organizerId, other.organizerId);
  eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } })).eventId!;

  // Three confirmed registrations; two people opted in to WhatsApp, one opted out.
  const people = await Promise.all([0, 1, 2].map((i) => prisma.user.create({ data: { email: `wa-person-${i}-${ts}@example.com`, passwordHash: "unused", fullName: `Person ${i}`, userType: "visitor" } })));
  userIds.push(...people.map((person) => person.id));
  for (const [i, person] of people.entries()) {
    await prisma.eventRegistration.create({ data: { eventId, userId: person.id, fullName: person.fullName!, email: person.email, status: "CONFIRMED" } });
    await prisma.whatsAppConsent.create({ data: { userId: person.id, phoneE164: `+9199000${ts % 10000}${i}`.slice(0, 15), status: i < 2 ? "OPTED_IN" : "OPTED_OUT", source: "test", consentText: "test" } });
  }

  const preview = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns/audience?eventId=${eventId}&audience=CONFIRMED_REGISTRATIONS`, auth(owner.token));
  assert.equal(preview.status, 200);
  assert.deepEqual(await preview.json(), { audience: "CONFIRMED_REGISTRATIONS", total: 3, optedIn: 2 });

  const holders = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns/audience?eventId=${eventId}&audience=TICKET_HOLDERS`, auth(owner.token));
  assert.deepEqual(await holders.json(), { audience: "TICKET_HOLDERS", total: 0, optedIn: 0 });

  const foreign = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns/audience?eventId=${eventId}&audience=CONFIRMED_REGISTRATIONS`, auth(other.token));
  assert.equal(foreign.status, 404, "another organizer cannot size this event's audience");

  const created = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns`, auth(owner.token, {
    method: "POST",
    body: JSON.stringify({ eventId, name: `Audience ${ts}`, message: "Doors open at 9", audience: "CONFIRMED_REGISTRATIONS" }),
  }));
  const campaignId = (await created.json()).campaign.id as string;
  campaignIds.push(campaignId);

  const sent = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns/${campaignId}/send`, auth(owner.token, { method: "POST" }));
  assert.equal(sent.status, 202, await sent.clone().text());
  assert.equal((await sent.json()).queuedRecipients, 2, "the person who opted out is not messaged");

  // One message went out, one failed.
  const recipients = await prisma.$queryRaw<Array<{ intent_id: string; user_id: string }>>`SELECT intent_id, user_id FROM whatsapp_campaign_recipients WHERE campaign_id = ${campaignId}::uuid ORDER BY user_id`;
  assert.equal(recipients.length, 2);
  for (const [i, recipient] of recipients.entries()) {
    await prisma.notificationDelivery.upsert({
      where: { intent_id_recipient_user_id_channel: { intent_id: recipient.intent_id, recipient_user_id: recipient.user_id, channel: "WHATSAPP" } },
      update: { status: i === 0 ? "DELIVERED" : "FAILED" },
      create: { intent_id: recipient.intent_id, recipient_user_id: recipient.user_id, channel: "WHATSAPP", status: i === 0 ? "DELIVERED" : "FAILED" },
    });
  }

  const list = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns?eventId=${eventId}`, auth(owner.token));
  const campaign = (await list.json()).campaigns.find((row: { id: string }) => row.id === campaignId);
  assert.equal(campaign.recipientCount, 2);
  assert.equal(campaign.sentCount, 1);
  assert.equal(campaign.failedCount, 1);
});
