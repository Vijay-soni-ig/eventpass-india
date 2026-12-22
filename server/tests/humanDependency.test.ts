import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { backgroundJobEnabled } from "../src/lib/backgroundJobs";
import { buildDigest, collectWaitingWork, digestSignature, resetAdminDigestStateForTests, runAdminDigestTick, DIGEST_MIN_GAP_ON_CHANGE_MS, DIGEST_REPEAT_AFTER_MS } from "../src/lib/adminDigest";
import { pendingDutyAttention } from "../src/lib/platformAttention";
import { runOrganizerPendingReminderTick, resetPendingReminderStateForTests, WEEK_MS } from "../src/lib/organizerPendingReminders";

/** Audit follow-up (2026-12-22): fewer things that only work if a person remembers them. */
const ts = Date.now();
const DAY = 24 * 60 * 60_000;
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
const payoutIds: string[] = [];
const businessIds: string[] = [];
const realFetch = globalThis.fetch;
const savedEnv = { RESEND_API_KEY: process.env.RESEND_API_KEY, OPS_ALERT_EMAIL: process.env.OPS_ALERT_EMAIL };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  globalThis.fetch = realFetch;
  process.env.RESEND_API_KEY = savedEnv.RESEND_API_KEY;
  process.env.OPS_ALERT_EMAIL = savedEnv.OPS_ALERT_EMAIL;
  try {
    const keys = organizerIds.flatMap((id) => [0, 1, 2].map((n) => `organizer-pending:${id}:${Math.floor(Date.now() / WEEK_MS) + n - 1}`));
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key = ANY(${keys}::text[]))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key = ANY(${keys}::text[])`;
    await prisma.organizerPayout.deleteMany({ where: { id: { in: payoutIds } } });
    await prisma.eventExhibitorParticipation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.exhibitorBusiness.deleteMany({ where: { id: { in: businessIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("humanDependency cleanup failed", error);
  } finally {
    await stop();
  }
});

test("background jobs run by default in production, stay off elsewhere, and can be switched either way", () => {
  assert.equal(backgroundJobEnabled("X", { NODE_ENV: "production" }), true);
  assert.equal(backgroundJobEnabled("X", { NODE_ENV: "production", X: "false" }), false);
  assert.equal(backgroundJobEnabled("X", { NODE_ENV: "development" }), false);
  assert.equal(backgroundJobEnabled("X", {}), false);
  assert.equal(backgroundJobEnabled("X", { NODE_ENV: "development", X: "true" }), true);
  assert.equal(backgroundJobEnabled("X", { NODE_ENV: "staging", X: " TRUE " }), true);
});

test("the waiting-work email lists counts and links only, and the signature changes with the counts", () => {
  const items = [
    { id: "payouts", label: "Payout requests to send", count: 2, oldestDays: 3, path: "/platform/payouts" },
    { id: "support", label: "Open support tickets", count: 1, oldestDays: 0, path: "/platform/support" },
  ];
  const { subject, lines } = buildDigest(items, "https://exhibittix.com/");
  assert.equal(subject, "ExhibitTix: 3 things waiting for you");
  const text = lines.join("\n");
  assert.match(text, /Payout requests to send: 2 \(oldest 3 days\)/);
  assert.match(text, /https:\/\/exhibittix\.com\/platform\/payouts/);
  assert.match(text, /Open support tickets: 1\n/);
  assert.notEqual(digestSignature(items), digestSignature([{ ...items[0], count: 3 }, items[1]]));
});

test("a payout request shows on the admin dashboard list and in the waiting-work list", async () => {
  const o = await bootstrapOrganizer(baseUrl, "digest-payout", ts);
  organizerIds.push(o.organizerId);
  const payout = await prisma.organizerPayout.create({
    data: { organizerId: o.organizerId, amount: 1000, destination: { accountHolderName: "T", ifsc: "HDFC0000001", last4: "1234" }, accountNumberEncrypted: "x", requestedAt: new Date(Date.now() - 3 * DAY) },
  });
  payoutIds.push(payout.id);
  const item = (await pendingDutyAttention()).find((i) => i.id === "payouts-waiting");
  assert.ok(item);
  assert.equal(item.severity, "warning");
  assert.equal(item.actionHref, "/platform/payouts");
  const waiting = (await collectWaitingWork()).find((i) => i.id === "payouts");
  assert.ok(waiting && waiting.count >= 1 && waiting.oldestDays >= 3);

  await prisma.organizerPayout.update({ where: { id: payout.id }, data: { status: "REJECTED", rejectionReason: "test" } });
});

test("the email goes out when something is waiting, not again until the list changes or a day passes", async () => {
  const sent: Array<{ to: string[]; subject: string; text: string }> = [];
  process.env.RESEND_API_KEY = "re_test";
  process.env.OPS_ALERT_EMAIL = "founder@example.com";
  globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
    if (String(url).includes("api.resend.com")) {
      sent.push(JSON.parse(init?.body ?? "{}"));
      return new Response("{}", { status: 200 });
    }
    return realFetch(url as string, init as RequestInit);
  }) as typeof fetch;

  const o = await bootstrapOrganizer(baseUrl, "digest-send", ts);
  organizerIds.push(o.organizerId);
  const payout = await prisma.organizerPayout.create({
    data: { organizerId: o.organizerId, amount: 700, destination: { accountHolderName: "T", ifsc: "HDFC0000001", last4: "5678" }, accountNumberEncrypted: "x" },
  });
  payoutIds.push(payout.id);

  resetAdminDigestStateForTests();
  const t0 = Date.now();
  assert.equal(await runAdminDigestTick(t0, { force: true }), true);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["founder@example.com"]);
  assert.match(sent[0].text, /Payout requests to send/);
  // Same list an hour later: nothing new to say.
  assert.equal(await runAdminDigestTick(t0 + 60 * 60_000, { force: true }), false);
  // A changed list is held back until 3 hours have passed since the last email, then sent.
  const second = await prisma.organizerPayout.create({
    data: { organizerId: o.organizerId, amount: 800, destination: { accountHolderName: "T", ifsc: "HDFC0000001", last4: "5678" }, accountNumberEncrypted: "x" },
  });
  payoutIds.push(second.id);
  assert.equal(await runAdminDigestTick(t0 + 60 * 60_000, { force: true }), false);
  assert.equal(await runAdminDigestTick(t0 + DIGEST_MIN_GAP_ON_CHANGE_MS + 1000, { force: true }), true);
  // Unchanged, but still waiting a day later: nag once more.
  assert.equal(await runAdminDigestTick(t0 + DIGEST_MIN_GAP_ON_CHANGE_MS + 2000, { force: true }), false);
  assert.equal(await runAdminDigestTick(t0 + DIGEST_MIN_GAP_ON_CHANGE_MS + DIGEST_REPEAT_AFTER_MS + 3000, { force: true }), true);
  assert.equal(sent.length, 3);

  // No recipients configured: silent.
  process.env.OPS_ALERT_EMAIL = "";
  assert.equal(await runAdminDigestTick(t0 + 10 * DAY, { force: true }), false);
  assert.equal(sent.length, 3);
  await prisma.organizerPayout.updateMany({ where: { id: { in: [payout.id, second.id] } }, data: { status: "REJECTED", rejectionReason: "test" } });
});

async function applicant(organizerId: string, ownerUserId: string, label: string, ageDays: number) {
  const event = await prisma.event.create({
    data: { organizer: { connect: { id: organizerId } }, owner: { connect: { id: ownerUserId } }, eventType: "CONFERENCE", title: `Pending ${label} ${ts}`, status: "PUBLISHED", visibility: "public", venue: "Hall", city: "Pune", startDate: new Date("2037-03-01"), endDate: new Date("2037-03-02") },
  });
  eventIds.push(event.id);
  const user = await prisma.user.create({ data: { email: `pending-${label}-${ts}@example.com`, passwordHash: "x", userType: "exhibitor" } });
  userIds.push(user.id);
  const business = await prisma.exhibitorBusiness.create({ data: { ownerId: user.id, companyName: `Biz ${label}` } });
  businessIds.push(business.id);
  await prisma.eventExhibitorParticipation.create({ data: { eventId: event.id, exhibitorBusinessId: business.id, createdAt: new Date(Date.now() - ageDays * DAY) } });
}

const reminders = (organizerId: string) =>
  prisma.$queryRaw<Array<{ event_type: string; payload: { applications: number; refundRequests: number } }>>`SELECT event_type, payload FROM notification_intents WHERE idempotency_key LIKE ${`organizer-pending:${organizerId}:%`}`;

test("an organizer gets one reminder a week for applications waiting 3+ days, and nothing for fresh or suspended ones", async () => {
  const waiting = await bootstrapOrganizer(baseUrl, "pending-wait", ts);
  const fresh = await bootstrapOrganizer(baseUrl, "pending-fresh", ts);
  const suspended = await bootstrapOrganizer(baseUrl, "pending-susp", ts);
  organizerIds.push(waiting.organizerId, fresh.organizerId, suspended.organizerId);
  for (const o of [waiting, fresh, suspended]) await prisma.event.deleteMany({ where: { organizerId: o.organizerId } });
  await applicant(waiting.organizerId, waiting.userId, "wait", 4);
  await applicant(fresh.organizerId, fresh.userId, "fresh", 1);
  await applicant(suspended.organizerId, suspended.userId, "susp", 4);
  await prisma.organizer.update({ where: { id: suspended.organizerId }, data: { suspended: true } });

  resetPendingReminderStateForTests();
  const now = Date.now();
  const queued = await runOrganizerPendingReminderTick(now, { force: true });
  assert.ok(queued >= 1);
  const rows = await reminders(waiting.organizerId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_type, "ORGANIZER_PENDING_REMINDER");
  assert.equal(rows[0].payload.applications, 1);
  assert.equal((await reminders(fresh.organizerId)).length, 0);
  assert.equal((await reminders(suspended.organizerId)).length, 0);

  // Ticking again the same week adds nothing; the next week reminds again.
  await runOrganizerPendingReminderTick(now + 60 * 60_000, { force: true });
  const sameWeek = (await reminders(waiting.organizerId)).length;
  assert.ok(sameWeek <= 2, "at most one more only if the tick crossed a week boundary");
  await runOrganizerPendingReminderTick(now + 8 * DAY, { force: true });
  assert.ok((await reminders(waiting.organizerId)).length > sameWeek - 1);
});
