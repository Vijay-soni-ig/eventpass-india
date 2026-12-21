import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const broadcastIds: string[] = [];
before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  await prisma.platformBroadcast.deleteMany({});
});
after(async () => {
  try {
    for (const id of broadcastIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key = ${`platform-broadcast:${id}`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key = ${`platform-broadcast:${id}`}`;
    }
    await prisma.platformBroadcast.deleteMany({ where: { id: { in: broadcastIds } } });
  } finally {
    await stop();
  }
});

const h = (t: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${t}` });

test("admin announcement: preview count must match, no links, limited per day, audited, admin only", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const visitor = await login(baseUrl, "visitor01@eventpass.test");
  assert.equal((await fetch(`${baseUrl}/api/platform/broadcasts`, { headers: h(visitor) })).status, 403);

  const preview = await (await fetch(`${baseUrl}/api/platform/broadcasts/preview?audience=organizers`, { headers: h(admin) })).json() as { recipients: number };
  assert.ok(preview.recipients > 0, "seed data has organizers");
  const send = (body: unknown) => fetch(`${baseUrl}/api/platform/broadcasts`, { method: "POST", headers: h(admin), body: JSON.stringify(body) });
  const base = { audience: "organizers", title: "Maintenance tonight", message: "The site will be slow between 1 and 2 AM." };

  assert.equal((await send({ ...base, message: "See https://example.com now", confirmRecipients: preview.recipients })).status, 400, "no links");
  assert.equal((await send({ ...base, confirmRecipients: preview.recipients + 7 })).status, 409, "count must match what was shown");
  const ok = await send({ ...base, confirmRecipients: preview.recipients });
  assert.equal(ok.status, 201, await ok.clone().text());
  const { broadcast } = await ok.json() as { broadcast: { id: string; recipientCount: number } };
  broadcastIds.push(broadcast.id);
  assert.equal(broadcast.recipientCount, preview.recipients);
  assert.ok(await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM notification_intents WHERE idempotency_key = ${`platform-broadcast:${broadcast.id}`}`.then((r) => r.length === 1));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.broadcast_sent", entityId: broadcast.id } }));

  for (let i = 0; i < 2; i++) {
    const r = await send({ ...base, title: `Again ${i}`, confirmRecipients: preview.recipients });
    assert.equal(r.status, 201);
    broadcastIds.push(((await r.json()) as { broadcast: { id: string } }).broadcast.id);
  }
  assert.equal((await send({ ...base, title: "Fourth one", confirmRecipients: preview.recipients })).status, 429, "3 per audience per day");
});

test("notification log and venue list are admin-only and filterable", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const visitor = await login(baseUrl, "visitor01@eventpass.test");
  for (const path of ["/api/platform/notification-log", "/api/platform/venues"]) {
    assert.equal((await fetch(`${baseUrl}${path}`, { headers: h(visitor) })).status, 403, path);
  }
  const log = await fetch(`${baseUrl}/api/platform/notification-log?status=FAILED&channel=EMAIL`, { headers: h(admin) });
  assert.equal(log.status, 200);
  const body = await log.json() as { deliveries: unknown[]; last7Days: Record<string, number> };
  assert.ok(Array.isArray(body.deliveries) && typeof body.last7Days === "object");
  assert.equal((await fetch(`${baseUrl}/api/platform/notification-log?channel=FAX`, { headers: h(admin) })).status, 400);
  const venues = await (await fetch(`${baseUrl}/api/platform/venues?status=active`, { headers: h(admin) })).json() as { venues: Array<{ organizer: { name: string } }>; total: number };
  assert.ok(venues.total >= 0 && Array.isArray(venues.venues));
});
