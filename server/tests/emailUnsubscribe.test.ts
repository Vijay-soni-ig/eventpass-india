import assert from "node:assert/strict";
import test, { after } from "node:test";
import { prisma } from "../src/lib/prisma";
import {
  applyUnsubscribe,
  createUnsubscribeToken,
  isOptionalEmailType,
  readUnsubscribeToken,
  unsubscribeLinks,
} from "../src/lib/emailUnsubscribe";

process.env.JWT_SECRET ??= "test-secret";

after(async () => {
  await prisma.$disconnect();
});

test("only reminder-style mail is optional; ticket and payment mail is never unsubscribable", () => {
  assert.equal(isOptionalEmailType("EVENT_CHECKOUT_REMINDER"), true);
  assert.equal(isOptionalEmailType("EVENT_TICKETS_CONFIRMED"), false);
  assert.equal(unsubscribeLinks("u1", "EVENT_TICKETS_CONFIRMED"), null);
  assert.ok(unsubscribeLinks("u1", "EVENT_WAITLIST_SPOT")?.oneClickUrl.includes("/api/public/email-unsubscribe?token="));
});

test("a token round-trips and a tampered or foreign-type token is refused", () => {
  const token = createUnsubscribeToken("user-1", "EVENT_WAITLIST_SPOT");
  assert.deepEqual(readUnsubscribeToken(token), { userId: "user-1", eventType: "EVENT_WAITLIST_SPOT" });
  const [payload, signature] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "user-2", t: "EVENT_WAITLIST_SPOT" })).toString("base64url");
  assert.equal(readUnsubscribeToken(`${forged}.${signature}`), null);
  assert.equal(readUnsubscribeToken(`${payload}.bad`), null);
  assert.equal(readUnsubscribeToken("garbage"), null);
  const other = createUnsubscribeToken("user-1", "EVENT_TICKETS_CONFIRMED");
  assert.equal(readUnsubscribeToken(other), null);
});

test("unsubscribing switches only that email type off for that user, and is repeatable", async () => {
  const user = await prisma.user.create({ data: { email: `unsub-${Date.now()}@example.test`, passwordHash: "x", fullName: "Unsub Test" } as never });
  try {
    const token = createUnsubscribeToken(user.id, "EVENT_CHECKOUT_REMINDER");
    assert.deepEqual(await applyUnsubscribe(token), { ok: true, eventType: "EVENT_CHECKOUT_REMINDER" });
    assert.deepEqual(await applyUnsubscribe(token), { ok: true, eventType: "EVENT_CHECKOUT_REMINDER" });
    const rows = await prisma.notificationChannelPreference.findMany({ where: { user_id: user.id } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].event_type, "EVENT_CHECKOUT_REMINDER");
    assert.equal(rows[0].channel, "EMAIL");
    assert.equal(rows[0].enabled, false);
    assert.deepEqual(await applyUnsubscribe(createUnsubscribeToken("missing-user", "EVENT_CHECKOUT_REMINDER")), { ok: false });
  } finally {
    await prisma.notificationChannelPreference.deleteMany({ where: { user_id: user.id } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
});
