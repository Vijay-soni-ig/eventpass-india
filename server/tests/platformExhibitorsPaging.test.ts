import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

// The platform Exhibitors list returned every business at once and the page filtered and rendered all of them.
// It now pages on the server with a total, and the filters count what they select.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const userIds: string[] = [];
const businessIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.exhibitorBusiness.deleteMany({ where: { id: { in: businessIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type Page = { exhibitors: { id: string; companyName: string | null }[]; total: number; page: number; pageSize: number };

test("exhibitors are paged with a total, filters count what they select, and a page past the end is clamped", async () => {
  for (let i = 0; i < 30; i += 1) {
    const owner = await prisma.user.create({ data: { email: `exh-paging-${i}-${ts}@example.com`, passwordHash: "unused", fullName: `Exh Owner ${i}`, userType: "exhibitor" } });
    userIds.push(owner.id);
    const business = await prisma.exhibitorBusiness.create({
      data: { ownerId: owner.id, companyName: `ExhPaging ${ts} ${String(i).padStart(2, "0")}`, businessType: i % 2 === 0 ? "Private Limited" : "LLP", createdAt: new Date(Date.UTC(2005, 0, 1, 0, i)), suspended: i === 5 },
    });
    businessIds.push(business.id);
  }
  const token = await login(baseUrl, "platform.admin@eventpass.test");
  const get = async (query: string) => {
    const res = await fetch(`${baseUrl}/api/platform/exhibitors?${query}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    return (await res.json()) as Page;
  };
  const mine = `search=${encodeURIComponent(`ExhPaging ${ts}`)}`;

  const first = await get(mine);
  assert.equal(first.total, 30);
  assert.equal(first.pageSize, 25);
  assert.equal(first.exhibitors.length, 25);
  const second = await get(`${mine}&page=2`);
  assert.equal(second.exhibitors.length, 5);
  assert.equal(new Set([...first.exhibitors, ...second.exhibitors].map((e) => e.id)).size, 30, "no business repeats across pages");
  assert.equal(second.exhibitors.at(-1)?.companyName, `ExhPaging ${ts} 00`, "newest first, so the oldest is last");

  // Filters count what they select (suspended: only business 5; category: the 15 LLPs).
  assert.equal((await get(`${mine}&suspended=true`)).total, 1);
  assert.equal((await get(`${mine}&category=LLP`)).total, 15);

  const beyond = await get(`${mine}&page=50`);
  assert.equal(beyond.page, 2);
  assert.equal(beyond.exhibitors.length, 5);
});
