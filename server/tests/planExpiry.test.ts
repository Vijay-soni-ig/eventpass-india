import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { getOrganizerEntitlement } from "../src/lib/entitlementService";
import { endLapsedPlans } from "../src/lib/planExpiry";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

async function newOrganizer(label: string) {
  const org = await bootstrapOrganizer(baseUrl, `plan-expiry-${label}`, ts);
  organizerIds.push(org.organizerId);
  return org;
}

const headers = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `plan-expiry-${Math.random()}` });

async function buyAndPay(token: string, organizerId: string, planCode: string) {
  const res = await fetch(`${baseUrl}/api/organizer/subscription/${organizerId}/purchase`, { method: "POST", headers: headers(token), body: JSON.stringify({ planCode }) });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  const paid = await fetch(`${baseUrl}/api/payments/${body.payment.id}/mock-complete`, { method: "POST", headers: headers(token), body: JSON.stringify({ outcome: "success" }) });
  assert.equal(paid.status, 200);
  return body.purchase.id as string;
}

const latestSub = (organizerId: string) => prisma.subscription.findFirstOrThrow({ where: { organizerId }, include: { plan: true }, orderBy: { createdAt: "desc" } });
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000);

test("a paid plan past its period gives Free limits at once, and the sweep moves it to Free once", async () => {
  const { token, organizerId } = await newOrganizer("lapsed");
  const purchaseId = await buyAndPay(token, organizerId, "starter");
  const sub = await latestSub(organizerId);
  assert.equal(sub.plan.code, "starter");

  // Still inside the period: Starter limits, and the sweep leaves it alone.
  assert.equal((await getOrganizerEntitlement(organizerId)).plan.code, "starter");
  await endLapsedPlans();
  assert.equal((await latestSub(organizerId)).plan.code, "starter");

  // Period over.
  await prisma.subscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: daysAgo(1) } });
  await prisma.planPurchase.update({ where: { id: purchaseId }, data: { periodEnd: daysAgo(1) } });

  const before = await getOrganizerEntitlement(organizerId);
  assert.equal(before.plan.code, "free", "limits drop to Free before the sweep runs");
  assert.equal(before.usage.find((u) => u.resource === "visitor")!.limit, 300);
  assert.equal((await latestSub(organizerId)).plan.code, "starter", "reading entitlements writes nothing");

  // The quote treats the organizer as unpaid again, so Starter can be bought.
  const quote = await fetch(`${baseUrl}/api/organizer/subscription/${organizerId}/plans`, { headers: headers(token) }).then((r) => r.json());
  assert.equal(quote.plans.find((p: { code: string }) => p.code === "starter").purchasable, true);

  await endLapsedPlans();
  const after = await latestSub(organizerId);
  assert.equal(after.plan.code, "free");
  assert.equal(after.status, "active");
  assert.equal(after.currentPeriodEnd, null);
  const audits = await prisma.auditLog.findMany({ where: { entityType: "Organizer", entityId: organizerId, action: "subscription.period_ended" } });
  assert.equal(audits.length, 1);
  assert.equal(audits[0].actorUserId, null);

  await endLapsedPlans();
  assert.equal(await prisma.auditLog.count({ where: { entityType: "Organizer", entityId: organizerId, action: "subscription.period_ended" } }), 1, "a second sweep changes nothing");
});

test("when one paid period ends, another purchase that is still running takes over", async () => {
  const { token, organizerId } = await newOrganizer("fallback");
  const starterId = await buyAndPay(token, organizerId, "starter");
  const annualId = await buyAndPay(token, organizerId, "growth_annual");
  const annual = await prisma.planPurchase.findUniqueOrThrow({ where: { id: annualId } });

  // Pretend the subscription is still on an older Starter period that has ended.
  const sub = await latestSub(organizerId);
  await prisma.subscription.update({ where: { id: sub.id }, data: { planId: (await prisma.planPurchase.findUniqueOrThrow({ where: { id: starterId } })).planId, currentPeriodEnd: daysAgo(2) } });
  await prisma.planPurchase.update({ where: { id: starterId }, data: { periodEnd: daysAgo(2) } });

  assert.equal((await getOrganizerEntitlement(organizerId)).plan.code, "free");
  await endLapsedPlans();
  const after = await latestSub(organizerId);
  assert.equal(after.plan.code, "growth_annual");
  assert.equal(after.currentPeriodEnd?.getTime(), annual.periodEnd?.getTime());
});

test("Free plans and paid plans without an end date never lapse", async () => {
  const free = await newOrganizer("free");
  const freeSub = await latestSub(free.organizerId);
  assert.equal(freeSub.plan.code, "free");

  const open = await newOrganizer("open-ended");
  const openSub = await latestSub(open.organizerId);
  await prisma.subscription.update({ where: { id: openSub.id }, data: { planId: "plan-growth", status: "active", currentPeriodEnd: null } });

  await endLapsedPlans();
  assert.equal((await latestSub(free.organizerId)).updatedAt.getTime(), freeSub.updatedAt.getTime());
  assert.equal((await latestSub(open.organizerId)).plan.code, "growth");
  assert.equal((await getOrganizerEntitlement(open.organizerId)).plan.code, "growth");
});
