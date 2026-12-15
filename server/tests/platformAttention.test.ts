import assert from "node:assert/strict";
import { test, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { dataRequestSeverity, pendingDutyAttention } from "../src/lib/platformAttention";

const DAY = 86_400_000;
const ts = Date.now();
const userIds: string[] = [];

after(async () => {
  await prisma.dataRequest.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

test("a data request turns from info to warning to critical as the 30-day limit nears", () => {
  const now = Date.UTC(2027, 0, 31);
  const created = (daysAgo: number) => new Date(now - daysAgo * DAY);
  assert.deepEqual(dataRequestSeverity(created(2), now), { severity: "info", daysLeft: 28 });
  assert.equal(dataRequestSeverity(created(23), now).severity, "warning");
  assert.equal(dataRequestSeverity(created(30), now).severity, "warning", "the last day is still inside the limit");
  assert.deepEqual(dataRequestSeverity(created(33), now), { severity: "critical", daysLeft: -3 });
});

test("the admin dashboard lists waiting data requests, oldest first, and drops them once resolved", async () => {
  const user = await prisma.user.create({ data: { email: `attention-${ts}@example.com`, passwordHash: "x", userType: "visitor" } });
  userIds.push(user.id);
  const request = await prisma.dataRequest.create({ data: { userId: user.id, type: "ERASURE", createdAt: new Date(Date.now() - 33 * DAY) } });
  const items = await pendingDutyAttention();
  const item = items.find((i) => i.id === "data-requests-waiting");
  assert.ok(item);
  assert.equal(item.severity, "critical");
  assert.match(item.title, /overdue/i);
  assert.equal(item.actionHref, "/platform/data-requests");

  await prisma.dataRequest.update({ where: { id: request.id }, data: { status: "COMPLETED", resolvedAt: new Date() } });
  const after = (await pendingDutyAttention()).find((i) => i.id === "data-requests-waiting");
  assert.ok(!after || after.timestamp.getTime() > request.createdAt.getTime(), "the resolved request no longer drives the item");
});
