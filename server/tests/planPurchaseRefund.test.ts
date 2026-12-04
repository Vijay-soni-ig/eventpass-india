import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const extraUserIds: string[] = [];
let adminToken: string;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `plan-refund-admin-${ts}@example.com`, password: "TestPassword123!", fullName: "Plan Refund Admin", userType: "visitor" }),
  }).then((r) => r.json());
  extraUserIds.push(signup.user.id);
  await prisma.user.update({ where: { id: signup.user.id }, data: { platformRole: "super_admin" } });
  adminToken = signup.token;
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await prisma.auditLog.deleteMany({ where: { actorUserId: { in: extraUserIds } } });
  if (extraUserIds.length) await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
  await stop();
  await prisma.$disconnect();
});

const headers = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `plan-refund-${Math.random()}` });

async function newOrganizer(label: string) {
  const org = await bootstrapOrganizer(baseUrl, `plan-refund-${label}`, ts);
  organizerIds.push(org.organizerId);
  return org;
}

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: headers(token), body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

async function buyAndPay(token: string, organizerId: string, planCode: string) {
  const bought = await call(token, "POST", `/api/organizer/subscription/${organizerId}/purchase`, { planCode });
  assert.equal(bought.status, 201, JSON.stringify(bought.body));
  const paid = await call(token, "POST", `/api/payments/${bought.body.payment.id}/mock-complete`, { outcome: "success" });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  return bought.body.purchase.id as string;
}

const planCode = async (organizerId: string) =>
  (await prisma.subscription.findFirstOrThrow({ where: { organizerId }, include: { plan: true }, orderBy: { createdAt: "desc" } })).plan.code;

const refundBody = (key = randomUUID()) => ({ reason: "CUSTOMER_REQUEST", reasonNote: "Organizer changed their mind within a week", idempotencyKey: key });

test("only a super admin can list or refund plan purchases; organizers can't reach them", async () => {
  const org = await newOrganizer("authz");
  const purchaseId = await buyAndPay(org.token, org.organizerId, "starter");
  assert.equal((await call(org.token, "GET", `/api/platform/plan-purchases?organizerId=${org.organizerId}`)).status, 403);
  assert.equal((await call(org.token, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody())).status, 403);

  // The organizer's own payment refund route doesn't know plan payments.
  const paymentId = (await prisma.planPurchase.findUniqueOrThrow({ where: { id: purchaseId } })).paymentId!;
  const viaOrganizer = await call(org.token, "POST", `/api/organizer/payments/${paymentId}/refund`, { reason: "OTHER", idempotencyKey: randomUUID() });
  assert.equal(viaOrganizer.status, 404);
  assert.equal(await prisma.refund.count({ where: { paymentId } }), 0);
  assert.equal(await planCode(org.organizerId), "starter");
});

test("a full refund takes the plan back only once the gateway confirms it, exactly once", async () => {
  const org = await newOrganizer("full");
  const purchaseId = await buyAndPay(org.token, org.organizerId, "starter");
  assert.equal(await planCode(org.organizerId), "starter");

  const listed = await call(adminToken, "GET", `/api/platform/plan-purchases?organizerId=${org.organizerId}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.total, 1);
  assert.equal(listed.body.purchases[0].canRefund, true);

  assert.equal((await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, { ...refundBody(), reasonNote: "" })).status, 400, "a note is required");

  const key = randomUUID();
  const started = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody(key));
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.equal(started.body.refund.status, "PROCESSING", "the mock gateway answers pending, like a real one often does");
  assert.equal(started.body.refund.amount, 7499.5, "always the full amount paid");
  assert.equal(started.body.purchase.status, "paid", "nothing changes before the gateway confirms");
  assert.equal(started.body.purchase.refundInProgress, true);
  assert.equal(await planCode(org.organizerId), "starter");

  // Same key again: the same refund, not a second one. A new key while one is running: refused.
  const replay = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody(key));
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.refund.id, started.body.refund.id);
  const second = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody());
  assert.equal(second.status, 409);
  assert.equal(second.body.code, "REFUND_IN_PROGRESS");

  const done = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refunds/${started.body.refund.id}/mock-complete`, { outcome: "success" });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.paymentStatus, "refunded");
  assert.equal(done.body.purchase.status, "refunded");
  assert.ok(done.body.purchase.refundedAt);
  assert.equal(done.body.purchase.canRefund, false);
  assert.equal(await planCode(org.organizerId), "free", "back on Free");

  // A duplicate gateway confirmation changes nothing.
  await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refunds/${started.body.refund.id}/mock-complete`, { outcome: "success" });
  assert.equal(await prisma.auditLog.count({ where: { entityId: org.organizerId, action: "subscription.plan_purchase_refunded" } }), 1);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: done.body.purchase.payment.id } });
  assert.equal(Number(payment.refundedAmount), 7499.5);

  const again = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody());
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "ALREADY_REFUNDED");
});

test("a failed gateway refund leaves the plan in place and can be retried", async () => {
  const org = await newOrganizer("failed");
  const purchaseId = await buyAndPay(org.token, org.organizerId, "starter");
  const started = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody());
  const failed = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refunds/${started.body.refund.id}/mock-complete`, { outcome: "failure" });
  assert.equal(failed.status, 200, JSON.stringify(failed.body));
  assert.equal(failed.body.refund.status, "FAILED");
  assert.equal(failed.body.purchase.status, "paid");
  assert.equal(failed.body.purchase.canRefund, true);
  assert.equal(await planCode(org.organizerId), "starter");
  const retry = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody());
  assert.equal(retry.status, 201, JSON.stringify(retry.body));
});

test("a free purchase has nothing to refund", async () => {
  const org = await newOrganizer("free-growth");
  const bought = await call(org.token, "POST", `/api/organizer/subscription/${org.organizerId}/purchase`, { planCode: "growth" });
  assert.equal(bought.status, 200, JSON.stringify(bought.body));
  assert.equal(bought.body.purchase.amount, 0);
  const res = await call(adminToken, "POST", `/api/platform/plan-purchases/${bought.body.purchase.id}/refund`, refundBody());
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "NOTHING_PAID");
  assert.equal(await planCode(org.organizerId), "growth");
});

test("refund undoes referral effects: spent credits come back, an unused earned credit is revoked", async () => {
  const referrer = await newOrganizer("ref-referrer");
  const referred = await newOrganizer("ref-referred");
  const code = (await call(referrer.token, "GET", `/api/organizer/subscription/${referrer.organizerId}/plans`)).body.referral.code as string;
  assert.equal((await call(referred.token, "POST", `/api/organizer/subscription/${referred.organizerId}/referral`, { code })).status, 200);

  // Referred buys -> referrer earns a credit. Refund it while unused -> revoked.
  const referredPurchase = await buyAndPay(referred.token, referred.organizerId, "starter");
  const earned = await prisma.referralCredit.findFirstOrThrow({ where: { referrerOrganizerId: referrer.organizerId } });
  assert.equal(earned.status, "available");
  const r1 = await call(adminToken, "POST", `/api/platform/plan-purchases/${referredPurchase}/refund`, refundBody());
  await call(adminToken, "POST", `/api/platform/plan-purchases/${referredPurchase}/refunds/${r1.body.refund.id}/mock-complete`, { outcome: "success" });
  assert.equal((await prisma.referralCredit.findUniqueOrThrow({ where: { id: earned.id } })).status, "revoked");
  const quote = (await call(referrer.token, "GET", `/api/organizer/subscription/${referrer.organizerId}/plans`)).body.plans.find((p: { code: string }) => p.code === "starter");
  assert.equal(quote.referralCreditAmount, 0, "a revoked credit can't be spent");

  // A credit spent on a purchase goes back to the buyer when that purchase is refunded.
  await prisma.referralCredit.update({ where: { id: earned.id }, data: { status: "available" } });
  const spendPurchase = await buyAndPay(referrer.token, referrer.organizerId, "starter");
  assert.equal((await prisma.referralCredit.findUniqueOrThrow({ where: { id: earned.id } })).status, "redeemed");
  const r2 = await call(adminToken, "POST", `/api/platform/plan-purchases/${spendPurchase}/refund`, refundBody());
  assert.equal(r2.body.refund.amount, 2499.5, "only the cash part is refunded");
  await call(adminToken, "POST", `/api/platform/plan-purchases/${spendPurchase}/refunds/${r2.body.refund.id}/mock-complete`, { outcome: "success" });
  const back = await prisma.referralCredit.findUniqueOrThrow({ where: { id: earned.id } });
  assert.equal(back.status, "available");
  assert.equal(back.reservedForPurchaseId, null);
  assert.equal(await planCode(referrer.organizerId), "free");
});

test("refund leaves a plan an admin has since changed alone", async () => {
  const org = await newOrganizer("admin-changed");
  const purchaseId = await buyAndPay(org.token, org.organizerId, "starter");
  const sub = await prisma.subscription.findFirstOrThrow({ where: { organizerId: org.organizerId }, orderBy: { createdAt: "desc" } });
  await prisma.subscription.update({ where: { id: sub.id }, data: { planId: "plan-growth" } });
  const r = await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refund`, refundBody());
  await call(adminToken, "POST", `/api/platform/plan-purchases/${purchaseId}/refunds/${r.body.refund.id}/mock-complete`, { outcome: "success" });
  assert.equal((await prisma.planPurchase.findUniqueOrThrow({ where: { id: purchaseId } })).status, "refunded");
  assert.equal(await planCode(org.organizerId), "growth");
});
