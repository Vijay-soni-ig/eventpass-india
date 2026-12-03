import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const extraUserIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  delete process.env.FOUNDING_OFFER_SLOT_LIMIT_FOR_TESTS;
  await cleanupOrganizers(organizerIds);
  if (extraUserIds.length) await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
  await stop();
  await prisma.$disconnect();
});

async function newOrganizer(label: string) {
  const org = await bootstrapOrganizer(baseUrl, `plan-purchase-${label}`, ts);
  organizerIds.push(org.organizerId);
  return org;
}

async function getPlans(token: string, organizerId: string) {
  const res = await fetch(`${baseUrl}/api/organizer/subscription/${organizerId}/plans`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json() };
}

async function purchase(token: string, organizerId: string, body: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/organizer/subscription/${organizerId}/purchase`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `plan-purchase-${organizerId}-${Math.random()}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function mockComplete(token: string, paymentId: string, outcome: "success" | "failure") {
  const res = await fetch(`${baseUrl}/api/payments/${paymentId}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `plan-purchase-pay-${paymentId}-${Math.random()}` },
    body: JSON.stringify({ outcome }),
  });
  return { status: res.status, body: await res.json() };
}

async function currentSubscription(organizerId: string) {
  return prisma.subscription.findFirstOrThrow({ where: { organizerId }, include: { plan: true }, orderBy: { createdAt: "desc" } });
}

const byCode = (plans: Array<{ code: string }>, code: string) => plans.find((p) => p.code === code) as Record<string, unknown>;

test("a new organizer sees server-priced plans with the founding and annual launch offers", async () => {
  const { token, organizerId } = await newOrganizer("quote");
  const { status, body } = await getPlans(token, organizerId);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.canPurchase, true);
  assert.equal(body.founding.isFoundingOrganizer, false);
  assert.ok(body.founding.slotsLeft > 0);

  const starter = byCode(body.plans, "starter");
  assert.equal(starter.listPrice, 14999);
  assert.equal(starter.amount, 7499.5);
  assert.equal(starter.offerCode, "founding_half_price");
  assert.equal(starter.claimsFoundingSlot, true);

  const growth = byCode(body.plans, "growth");
  assert.equal(growth.amount, 0);
  assert.equal(growth.offerCode, "founding_first_growth_free");

  const annual = byCode(body.plans, "growth_annual");
  assert.equal(annual.listPrice, 149000);
  assert.equal(annual.amount, 99000);
  assert.equal(annual.offerCode, "launch_annual");
  assert.equal(annual.claimsFoundingSlot, false, "the annual launch price does not use a founding slot");
});

test("the free first Growth event activates Growth at once, claims a founding slot, and can't be used twice", async () => {
  const { token, organizerId, userId } = await newOrganizer("free-growth");
  const res = await purchase(token, organizerId, { planCode: "growth" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.activated, true);
  assert.equal(res.body.payment, null);
  assert.equal(res.body.purchase.amount, 0);
  assert.equal(res.body.purchase.offerCode, "founding_first_growth_free");

  const sub = await currentSubscription(organizerId);
  assert.equal(sub.plan.code, "growth");
  assert.equal(sub.status, "active");
  assert.ok(sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() > Date.now() + 360 * 86400000, "a purchase covers about 12 months");

  const founding = await prisma.foundingOrganizer.findUniqueOrThrow({ where: { organizerId } });
  assert.ok(founding.freeGrowthUsedAt);
  assert.ok(founding.discountEndsAt.getTime() > Date.now() + 700 * 86400000, "50% lasts about 24 months");

  const audit = await prisma.auditLog.findFirst({ where: { entityType: "Organizer", entityId: organizerId, action: "subscription.plan_purchased" } });
  assert.ok(audit);
  assert.equal(audit!.actorUserId, userId);

  // Growth is active now: buying Growth or Starter again is refused; the annual upgrade stays open.
  const after = await getPlans(token, organizerId);
  assert.equal(byCode(after.body.plans, "growth").purchasable, false);
  assert.equal(byCode(after.body.plans, "starter").purchasable, false);
  assert.equal(byCode(after.body.plans, "growth_annual").purchasable, true);
  const again = await purchase(token, organizerId, { planCode: "growth" });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(again.body.code, "PLAN_ALREADY_ACTIVE");
});

test("a paid purchase switches the plan only after the payment is verified, on the platform account", async () => {
  const { token, organizerId } = await newOrganizer("paid-starter");
  const res = await purchase(token, organizerId, { planCode: "starter" });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.activated, false);
  assert.equal(res.body.purchase.amount, 7499.5);
  assert.ok(res.body.order?.providerOrderId);
  const paymentId = res.body.payment.id as string;

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(Number(payment.amount), 7499.5);
  assert.equal(payment.paymentAccountId, null, "plan money goes to the platform account, not an organizer account");
  assert.equal(Number(payment.organizerAmount), 0);
  assert.equal(Number(payment.platformRevenueAmount), 7499.5);

  assert.equal((await currentSubscription(organizerId)).plan.code, "free", "nothing changes before payment");

  // Opening it again resumes the same order instead of creating a second one.
  const resumed = await purchase(token, organizerId, { planCode: "starter" });
  assert.equal(resumed.status, 201, JSON.stringify(resumed.body));
  assert.equal(resumed.body.payment.id, paymentId);
  assert.equal(await prisma.planPurchase.count({ where: { organizerId } }), 1);

  const paid = await mockComplete(token, paymentId, "success");
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.payment.status, "paid");

  const sub = await currentSubscription(organizerId);
  assert.equal(sub.plan.code, "starter");
  assert.equal(sub.status, "active");
  const row = await prisma.planPurchase.findFirstOrThrow({ where: { organizerId } });
  assert.equal(row.status, "paid");
  assert.ok(row.paidAt && row.periodEnd);

  // A duplicate success delivery changes nothing.
  const updatedAt = sub.updatedAt.getTime();
  await mockComplete(token, paymentId, "success");
  assert.equal((await currentSubscription(organizerId)).updatedAt.getTime(), updatedAt);
  assert.equal(await prisma.auditLog.count({ where: { entityType: "Organizer", entityId: organizerId, action: "subscription.plan_purchased" } }), 1);
});

test("a failed payment leaves the plan unchanged and marks the purchase failed", async () => {
  const { token, organizerId } = await newOrganizer("failed");
  const res = await purchase(token, organizerId, { planCode: "growth_annual" });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.purchase.amount, 99000);
  const failed = await mockComplete(token, res.body.payment.id, "failure");
  assert.equal(failed.body.payment.status, "failed");
  assert.equal((await currentSubscription(organizerId)).plan.code, "free");
  assert.equal((await prisma.planPurchase.findFirstOrThrow({ where: { organizerId } })).status, "failed");
  assert.equal(await prisma.foundingOrganizer.count({ where: { organizerId } }), 0, "the annual launch price does not claim a founding slot");
});

test("only the owner can buy, and only for their own organizer; the body can't set the price", async () => {
  const a = await newOrganizer("authz-a");
  const b = await newOrganizer("authz-b");

  const crossView = await getPlans(b.token, a.organizerId);
  assert.equal(crossView.status, 403);
  const crossBuy = await purchase(b.token, a.organizerId, { planCode: "starter" });
  assert.equal(crossBuy.status, 403);

  // An admin team member can see billing but can't spend money on a plan.
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `plan-purchase-admin-${ts}` },
    body: JSON.stringify({ email: `plan-purchase-admin-${ts}@example.com`, password: "testpass123", fullName: "Plan Admin", userType: "visitor" }),
  }).then((r) => r.json());
  extraUserIds.push(signup.user.id);
  await prisma.organizerMembership.create({ data: { organizerId: a.organizerId, userId: signup.user.id, role: "admin", status: "active" } });
  const adminView = await getPlans(signup.token, a.organizerId);
  assert.equal(adminView.status, 200);
  assert.equal(adminView.body.canPurchase, false);
  const adminBuy = await purchase(signup.token, a.organizerId, { planCode: "starter" });
  assert.equal(adminBuy.status, 403);

  const tampered = await purchase(a.token, a.organizerId, { planCode: "starter", amount: 1 });
  assert.equal(tampered.status, 400);
  const enterprise = await purchase(a.token, a.organizerId, { planCode: "enterprise" });
  assert.equal(enterprise.status, 400);
  assert.equal(await prisma.planPurchase.count({ where: { organizerId: a.organizerId } }), 0);
});

test("when the founding slots are gone, plans are full price and no slot is claimed", async () => {
  const { token, organizerId } = await newOrganizer("sold-out");
  process.env.FOUNDING_OFFER_SLOT_LIMIT_FOR_TESTS = String(await prisma.foundingOrganizer.count());
  try {
    const quotes = await getPlans(token, organizerId);
    assert.equal(quotes.body.founding.slotsLeft, 0);
    assert.equal(byCode(quotes.body.plans, "growth").amount, 24999);
    assert.equal(byCode(quotes.body.plans, "growth").offerCode, null);
    const res = await purchase(token, organizerId, { planCode: "starter" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.purchase.amount, 14999);
    assert.equal(await prisma.foundingOrganizer.count({ where: { organizerId } }), 0);
  } finally {
    delete process.env.FOUNDING_OFFER_SLOT_LIMIT_FOR_TESTS;
  }
});

test("two concurrent free Growth claims for one organizer activate it exactly once", async () => {
  const { token, organizerId } = await newOrganizer("race");
  const [r1, r2] = await Promise.all([purchase(token, organizerId, { planCode: "growth" }), purchase(token, organizerId, { planCode: "growth" })]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409], JSON.stringify([r1.body, r2.body]));
  assert.equal(await prisma.planPurchase.count({ where: { organizerId, status: "paid" } }), 1);
  assert.equal(await prisma.foundingOrganizer.count({ where: { organizerId } }), 1);
});
