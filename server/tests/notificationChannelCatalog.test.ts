import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { CATALOG_EVENT_TYPES, audiencesFor, notificationCatalog } from "../src/lib/notificationChannelCatalog";
import { NOTIFICATION_EVENTS } from "../src/lib/notificationEventRegistry";
import { getNotificationTemplate } from "../src/lib/notificationTemplates";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.$executeRaw`DELETE FROM notification_channel_preferences WHERE user_id = ANY(${userIds}::text[])`;
    await cleanupOrganizers(organizerIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type Settings = {
  preferences: { eventType: string; channel: string; enabled: boolean }[];
  catalog: { eventType: string; audience: string; label: string; channels: string[] }[];
};

const getSettings = async (token: string) => {
  const res = await fetch(`${baseUrl}/api/notifications/channel-preferences`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  return (await res.json()) as Settings;
};

test("every catalogue entry is a real notification, offered only on channels its template sends", () => {
  const all = notificationCatalog(["attendee", "organizer", "exhibitor", "support"]);
  assert.equal(new Set(CATALOG_EVENT_TYPES).size, CATALOG_EVENT_TYPES.length, "no duplicates");
  for (const item of all) {
    assert.ok(NOTIFICATION_EVENTS[item.eventType], `${item.eventType} has a recipient rule`);
    const template = getNotificationTemplate(item.eventType);
    assert.ok(template, `${item.eventType} has a template`);
    for (const channel of item.channels) assert.ok(template.channels.includes(channel), `${item.eventType} is not sent by ${channel}`);
  }
  // Templates without WhatsApp never offer it, even where the recipient rule would.
  const published = all.find((item) => item.eventType === "EVENT_PUBLISHED")!;
  assert.deepEqual(published.channels, ["IN_APP", "EMAIL", "PUSH"]);
  assert.deepEqual(all.find((item) => item.eventType === "EXHIBITOR_APPLICATION_SUBMITTED")!.channels, ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"]);
  assert.deepEqual(all.find((item) => item.eventType === "WHATSAPP_CAMPAIGN")!.channels, ["WHATSAPP"]);
});

test("groups follow the account: organizers, exhibitors and visitors each see what can reach them", () => {
  const none = { platformAdmin: false, organizer: [], exhibitor: [] };
  assert.deepEqual(audiencesFor("visitor", none), ["attendee"]);
  assert.deepEqual(audiencesFor("exhibitor", none), ["attendee", "exhibitor"]);
  assert.deepEqual(audiencesFor("visitor", { ...none, organizer: [{}] }), ["attendee", "organizer"]);
  assert.deepEqual(audiencesFor("visitor", { ...none, platformAdmin: true }), ["attendee", "support"]);
});

test("the settings API returns the catalogue for the caller, and a switch persists", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, `notif-catalog`, ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  const settings = await getSettings(organizer.token);
  const audiences = new Set(settings.catalog.map((item) => item.audience));
  assert.ok(audiences.has("organizer") && audiences.has("attendee"));
  assert.ok(!audiences.has("support"));
  assert.ok(settings.catalog.some((item) => item.eventType === "EXHIBITOR_APPLICATION_SUBMITTED"));
  // Never-sent assignment notifications are not offered.
  assert.ok(!settings.catalog.some((item) => item.eventType === "PARTICIPANT_SESSION_ASSIGNED"));

  const put = await fetch(`${baseUrl}/api/notifications/channel-preferences`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${organizer.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ eventType: "PARTICIPANT_CREATED", channel: "EMAIL", enabled: false }),
  });
  assert.equal(put.status, 200);
  const after = await getSettings(organizer.token);
  assert.equal(after.preferences.find((p) => p.eventType === "PARTICIPANT_CREATED" && p.channel === "EMAIL")?.enabled, false);

  const visitor = await signupUser(baseUrl, `notif-catalog-visitor-${ts}@example.com`, "Catalog Visitor", "visitor");
  userIds.push(visitor.userId);
  const visitorSettings = await getSettings(visitor.token);
  assert.deepEqual([...new Set(visitorSettings.catalog.map((item) => item.audience))], ["attendee"]);
});
