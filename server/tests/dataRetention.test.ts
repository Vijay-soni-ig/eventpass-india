import assert from "node:assert/strict";
import { test, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { runRetention } from "../src/lib/retention";

const ts = Date.now();
const email = `retention-${ts}@example.com`;
const DAY = 24 * 60 * 60 * 1000;
let userId = "";

after(async () => {
  await prisma.emailLoginCode.deleteMany({ where: { email } });
  if (userId) {
    await prisma.notification.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
  }
  await prisma.$disconnect();
});

test("retention deletes old login codes and old read notifications, keeps recent ones", async () => {
  const now = new Date();
  const old = await prisma.emailLoginCode.create({ data: { email, codeHash: "x", expiresAt: new Date(now.getTime() - 8 * DAY) } });
  const recent = await prisma.emailLoginCode.create({ data: { email, codeHash: "y", expiresAt: new Date(now.getTime() - 1 * DAY) } });

  userId = (await prisma.user.create({ data: { email: `ret-user-${ts}@example.com`, passwordHash: "x", userType: "visitor" } })).id;
  const base = { userId, type: "EVENT_UPDATED" as const, title: "t", message: "m", entityType: "Event", actionUrl: "/", sourceVersion: "test" };
  const oldRead = await prisma.notification.create({ data: { ...base, entityId: "a", readAt: new Date(now.getTime() - 400 * DAY) } });
  const recentRead = await prisma.notification.create({ data: { ...base, entityId: "b", readAt: new Date(now.getTime() - 10 * DAY) } });
  const oldUnread = await prisma.notification.create({ data: { ...base, entityId: "c", createdAt: new Date(now.getTime() - 400 * DAY) } });

  const result = await runRetention(now);
  assert.ok(result.emailLoginCodes >= 1 && result.readNotifications >= 1);

  assert.equal(await prisma.emailLoginCode.findUnique({ where: { id: old.id } }), null);
  assert.ok(await prisma.emailLoginCode.findUnique({ where: { id: recent.id } }));
  assert.equal(await prisma.notification.findUnique({ where: { id: oldRead.id } }), null);
  assert.ok(await prisma.notification.findUnique({ where: { id: recentRead.id } }));
  assert.ok(await prisma.notification.findUnique({ where: { id: oldUnread.id } }), "unread notifications are never auto-deleted");
});
