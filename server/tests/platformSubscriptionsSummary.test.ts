import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login, setSubscription } from "./helpers/entitlementFixtures";

// The platform Subscriptions screen's tiles: monthly recurring revenue is what paying subscriptions bring in (a
// trial has not paid anything yet), and every status is counted, including inactive.

let stop: () => Promise<void>;
let baseUrl: string;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function summaryFor(token: string, search: string) {
  const res = await fetch(`${baseUrl}/api/platform/subscriptions?search=${encodeURIComponent(search)}&limit=100`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  return (await res.json()) as { summary: { active: number; trialing: number; inactive: number; paying: number; free: number; mrr: number }; total: number; subscriptions: { organizerId: string }[] };
}

test("MRR counts active subscriptions only, and the summary counts inactive ones", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const plan = await prisma.plan.findUniqueOrThrow({ where: { id: "plan-growth-annual" } });
  assert.equal(plan.billingInterval, "yearly");
  assert.ok(Number(plan.price) > 0);

  const tag = `subsum${ts}`;
  const active = await bootstrapOrganizer(baseUrl, `${tag}-a`, ts);
  const trial = await bootstrapOrganizer(baseUrl, `${tag}-t`, ts);
  const inactive = await bootstrapOrganizer(baseUrl, `${tag}-i`, ts);
  organizerIds.push(active.organizerId, trial.organizerId, inactive.organizerId);
  await prisma.organizer.updateMany({ where: { id: { in: organizerIds } }, data: { name: tag } });
  await setSubscription(active.organizerId, "growth-annual", "active");
  await setSubscription(trial.organizerId, "growth-annual", "trialing");
  await prisma.subscription.updateMany({ where: { organizerId: inactive.organizerId }, data: { status: "inactive" } });

  const result = await summaryFor(admin, tag);
  assert.equal(result.total, 3);
  assert.equal(result.summary.active, 1);
  assert.equal(result.summary.trialing, 1);
  assert.equal(result.summary.inactive, 1);
  // A trial of a paid plan is neither paying nor on Free.
  assert.equal(result.summary.paying, 1);
  assert.equal(result.summary.free, 0);
  // Only the paying subscription adds to MRR.
  assert.equal(result.summary.mrr, Number((Number(plan.price) / 12).toFixed(2)));
  // Ties in creation time do not shuffle pages: the same set comes back page by page.
  const seen = new Set<string>();
  for (const page of [1, 2, 3]) {
    const r = await fetch(`${baseUrl}/api/platform/subscriptions?search=${tag}&limit=1&page=${page}`, { headers: { Authorization: `Bearer ${admin}` } });
    const body = (await r.json()) as { subscriptions: { organizerId: string }[] };
    for (const row of body.subscriptions) seen.add(row.organizerId);
  }
  assert.equal(seen.size, 3);
});
