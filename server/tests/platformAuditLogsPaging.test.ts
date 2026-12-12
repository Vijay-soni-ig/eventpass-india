import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

// The platform audit log listing stopped at the newest 300 events with no paging, and its action and entity type
// filters only matched a whole name. It now pages with a total, matches part of a name and includes the whole end day.

let baseUrl: string;
let stop: () => Promise<void>;
const marker = `auditpage${Date.now()}`;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityType: { startsWith: marker } } });
  await stop();
  await prisma.$disconnect();
});

type Page = { logs: { id: string; action: string; entityType: string }[]; total: number; page: number; pageSize: number };

test("audit logs page past 300 events, match part of a name, include the whole end day, and refuse a reversed range", async () => {
  // 320 events on one day (more than the old cap), plus one event of another kind a day later.
  const day = Date.UTC(2004, 4, 10, 8, 0, 0);
  await prisma.auditLog.createMany({
    data: Array.from({ length: 320 }, (_, i) => ({ action: `${marker}.thing_changed`, entityType: `${marker}Thing`, createdAt: new Date(day + i * 1000) })),
  });
  await prisma.auditLog.create({ data: { action: `${marker}.OTHER_done`, entityType: `${marker}Other`, createdAt: new Date(Date.UTC(2004, 4, 11, 23, 30, 0)) } });

  const token = await login(baseUrl, "platform.admin@eventpass.test");
  const get = async (query: string) => {
    const res = await fetch(`${baseUrl}/api/platform/audit-logs?${query}`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: res.status, body: (await res.json()) as Page };
  };

  const first = await get(`action=${marker}.thing`);
  assert.equal(first.body.total, 320, "every event is counted, not just 300");
  assert.equal(first.body.pageSize, 25);
  assert.equal(first.body.logs.length, 25);
  const last = await get(`action=${marker}.thing&page=13`);
  assert.equal(last.body.logs.length, 20);
  const beyond = await get(`action=${marker}.thing&page=999`);
  assert.equal(beyond.body.page, 13, "a page past the end is clamped");

  // Part of a name, any case.
  assert.equal((await get(`action=${marker.toUpperCase()}.OTHER`)).body.total, 1);
  assert.equal((await get(`entityType=${marker}oth`)).body.total, 1);

  // A date-only end date includes that whole day (the other event is at 23:30).
  assert.equal((await get(`entityType=${marker}&from=2004-05-11&to=2004-05-11`)).body.total, 1);
  assert.equal((await get(`entityType=${marker}&from=2004-05-10&to=2004-05-10`)).body.total, 320);

  const reversed = await get(`from=2004-05-12&to=2004-05-10`);
  assert.equal(reversed.status, 400);
});
