import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { getOrganizerTrends } from "../src/lib/organizerTrends";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

/** The dashboard charts: one row per day, money only for callers who may see payments, and a sensible period. */

let baseUrl: string;
let stop: () => Promise<void>;
let ownerToken: string;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  ownerToken = await login(baseUrl, "org1.owner@eventpass.test");
});
after(async () => {
  await stop();
  await prisma.$disconnect();
});

const get = (token: string | null, query = "") =>
  fetch(`${baseUrl}/api/organizer/analytics/trends${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

test("an organizer with nothing yet gets a full run of zero days, and no revenue without payment access", async () => {
  const organizer = await prisma.organizer.create({ data: { name: `Trends ${Date.now()}` } });
  try {
    const from = new Date("2026-12-01T00:00:00.000Z");
    const to = new Date("2026-12-10T23:59:59.999Z");
    const noMoney = await getOrganizerTrends({ organizerIds: [organizer.id], revenueOrganizerIds: [], from, to });
    assert.equal(noMoney.days.length, 10);
    assert.ok(noMoney.days.every((d) => d.tickets === 0 && d.revenue === null));
    assert.deepEqual(noMoney.topEvents, []);
    const withMoney = await getOrganizerTrends({ organizerIds: [organizer.id], revenueOrganizerIds: [organizer.id], from, to });
    assert.ok(withMoney.days.every((d) => d.revenue === 0));
  } finally {
    await prisma.organizer.delete({ where: { id: organizer.id } });
  }
});

test("the trends route needs a sign-in, answers for an organizer owner, and refuses an over-long period", async () => {
  assert.equal((await get(null)).status, 401);
  const ok = await get(ownerToken, "?from=2026-11-21&to=2026-12-20");
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.days.length, 30);
  assert.ok(Array.isArray(body.topEvents));
  assert.equal((await get(ownerToken, "?from=2025-01-01&to=2026-12-20")).status, 400);
});
