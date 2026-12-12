import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

// Erasure requests are legal requests. The admin list used to return the newest 200 of every status, so a pending
// request that had waited a long time could be pushed off it by resolved ones and never be seen.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.dataRequest.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type Listing = { requests: { id: string; status: string; user: { email: string } }[]; total: number; page: number; pageSize: number; counts: Record<string, number> };

test("a long-waiting pending request stays on the list behind hundreds of resolved ones, oldest first", async () => {
  const token = await login(baseUrl, "platform.admin@eventpass.test");
  const get = async (query: string) => {
    const res = await fetch(`${baseUrl}/api/platform/data-requests?${query}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    return (await res.json()) as Listing;
  };
  const before0 = (await get("status=PENDING")).counts;

  // One pending request made long ago, a newer pending one, and 210 resolved requests that are newer than both.
  const make = async (label: string) => {
    const user = await prisma.user.create({ data: { email: `dr-${label}-${ts}@example.com`, passwordHash: "unused", fullName: `DR ${label}`, userType: "visitor" } });
    userIds.push(user.id);
    return user;
  };
  const oldUser = await make("old");
  const newUser = await make("new");
  await prisma.dataRequest.create({ data: { userId: oldUser.id, status: "PENDING", createdAt: new Date("2006-01-01T00:00:00Z") } });
  await prisma.dataRequest.create({ data: { userId: newUser.id, status: "PENDING", createdAt: new Date("2006-03-01T00:00:00Z") } });
  const resolved = await make("resolved");
  await prisma.dataRequest.createMany({
    data: Array.from({ length: 210 }, (_, i) => ({ userId: resolved.id, status: "COMPLETED" as const, createdAt: new Date(Date.UTC(2006, 5, 1, 0, 0, i)), resolvedAt: new Date(Date.UTC(2006, 5, 2)) })),
  });

  // The pending list holds exactly the pending requests, the one waiting longest first.
  const pending = await get("status=PENDING&pageSize=100");
  const mine = pending.requests.filter((r) => r.user.email.endsWith(`-${ts}@example.com`)).map((r) => r.user.email);
  assert.deepEqual(mine, [`dr-old-${ts}@example.com`, `dr-new-${ts}@example.com`]);
  assert.equal(pending.counts.PENDING, before0.PENDING + 2);
  assert.equal(pending.counts.COMPLETED, before0.COMPLETED + 210);

  // The completed list is paged past the old 200 cap.
  const completed = await get("status=COMPLETED&page=9&pageSize=25");
  assert.ok(completed.total >= 210);
  assert.equal(completed.page, 9);
  const clamped = await get("status=COMPLETED&page=99999");
  assert.equal(clamped.page, Math.ceil(clamped.total / clamped.pageSize));

  assert.equal((await fetch(`${baseUrl}/api/platform/data-requests?status=BOGUS`, { headers: { Authorization: `Bearer ${token}` } })).status, 400);
});
