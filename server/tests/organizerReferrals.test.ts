import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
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
  const org = await bootstrapOrganizer(baseUrl, `referral-${label}`, ts);
  organizerIds.push(org.organizerId);
  return org;
}

const headers = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `referral-${Math.random()}` });

async function getPlans(token: string, organizerId: string) {
  const res = await fetch(`${baseUrl}/api/organizer/subscription/${organizerId}/plans`, { headers: headers(token) });
  return { status: res.status, body: await res.json() };
}

async function applyCode(token: string, organizerId: string, code: string) {
  const res = await fetch(`${baseUrl}/api/organizer/subscription/${organizerId}/referral`, { method: "POST", headers: headers(token), body: JSON.stringify({ code }) });
  return { status: res.status, body: await res.json() };
}

async function buy(token: string, organizerId: string, planCode: string) {
  const res = await fetch(`${baseUrl}/api/organizer/subscription/${organizerId}/purchase`, { method: "POST", headers: headers(token), body: JSON.stringify({ planCode }) });
  return { status: res.status, body: await res.json() };
}

async function pay(token: string, paymentId: string, outcome: "success" | "failure") {
  const res = await fetch(`${baseUrl}/api/payments/${paymentId}/mock-complete`, { method: "POST", headers: headers(token), body: JSON.stringify({ outcome }) });
  return { status: res.status, body: await res.json() };
}

const starterOf = (plans: Array<Record<string, unknown>>) => plans.find((p) => p.code === "starter")!;

test("referral: code use rules, reward on the referred organizer's first paid plan, and credit spending", async () => {
  const referrer = await newOrganizer("referrer");
  const referred = await newOrganizer("referred");

  const referrerPlans = await getPlans(referrer.token, referrer.organizerId);
  assert.equal(referrerPlans.status, 200, JSON.stringify(referrerPlans.body));
  const code = referrerPlans.body.referral.code as string;
  assert.match(code, /^[A-Z2-9]{8}$/);
  assert.equal(referrerPlans.body.referral.canEnterCode, true);

  // Own code, unknown code, and someone else's organizer are refused.
  assert.equal((await applyCode(referrer.token, referrer.organizerId, code)).status, 400);
  assert.equal((await applyCode(referred.token, referred.organizerId, "NOSUCHCODE")).status, 404);
  assert.equal((await applyCode(referrer.token, referred.organizerId, code)).status, 403);

  const applied = await applyCode(referred.token, referred.organizerId, code.toLowerCase());
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.equal((await applyCode(referred.token, referred.organizerId, code)).status, 409, "a code can only be set once");

  // The referrer can't now use the code of the organizer they referred.
  const referredCode = (await getPlans(referred.token, referred.organizerId)).body.referral.code as string;
  assert.equal((await applyCode(referrer.token, referrer.organizerId, referredCode)).status, 400);

  // Referred organizer pays for Starter: the referrer earns one INR 5,000 credit.
  const purchase = await buy(referred.token, referred.organizerId, "starter");
  assert.equal(purchase.status, 201, JSON.stringify(purchase.body));
  assert.equal(await prisma.referralCredit.count({ where: { referrerOrganizerId: referrer.organizerId } }), 0, "no credit before payment");
  await pay(referred.token, purchase.body.payment.id, "success");
  await pay(referred.token, purchase.body.payment.id, "success");
  const credits = await prisma.referralCredit.findMany({ where: { referrerOrganizerId: referrer.organizerId } });
  assert.equal(credits.length, 1, "duplicate payment deliveries earn one credit");
  assert.equal(Number(credits[0].amount), 5000);
  assert.equal(credits[0].status, "available");
  assert.ok(await prisma.auditLog.findFirst({ where: { entityType: "Organizer", entityId: referrer.organizerId, action: "referral.credit_earned" } }));

  // The referrer's quote now takes the credit off.
  const quoted = starterOf((await getPlans(referrer.token, referrer.organizerId)).body.plans);
  assert.equal(quoted.offerPrice, 7499.5);
  assert.equal(quoted.referralCreditAmount, 5000);
  assert.equal(quoted.amount, 2499.5);

  // Spending: reserved while unpaid, back to available on failure, redeemed on success.
  const first = await buy(referrer.token, referrer.organizerId, "starter");
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(Number(first.body.payment.amount), 2499.5);
  assert.equal(first.body.purchase.referralCreditAmount, 5000);
  assert.equal((await prisma.referralCredit.findUniqueOrThrow({ where: { id: credits[0].id } })).status, "reserved");
  await pay(referrer.token, first.body.payment.id, "failure");
  assert.equal((await prisma.referralCredit.findUniqueOrThrow({ where: { id: credits[0].id } })).status, "available");

  const second = await buy(referrer.token, referrer.organizerId, "starter");
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.notEqual(second.body.payment.id, first.body.payment.id);
  await pay(referrer.token, second.body.payment.id, "success");
  const spent = await prisma.referralCredit.findUniqueOrThrow({ where: { id: credits[0].id } });
  assert.equal(spent.status, "redeemed");
  assert.ok(spent.redeemedAt);
  assert.equal(starterOf((await getPlans(referrer.token, referrer.organizerId)).body.plans).referralCreditAmount, 0);
});

test("referral: no reward for a free plan, and no code after a paid plan", async () => {
  const referrer = await newOrganizer("referrer-2");
  const code = (await getPlans(referrer.token, referrer.organizerId)).body.referral.code as string;

  const freeGrowth = await newOrganizer("free-growth");
  assert.equal((await applyCode(freeGrowth.token, freeGrowth.organizerId, code)).status, 200);
  const activated = await buy(freeGrowth.token, freeGrowth.organizerId, "growth");
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  assert.equal(activated.body.purchase.amount, 0);
  assert.equal(await prisma.referralCredit.count({ where: { referrerOrganizerId: referrer.organizerId } }), 0, "nothing paid, nothing earned");

  const late = await newOrganizer("late");
  const paid = await buy(late.token, late.organizerId, "starter");
  await pay(late.token, paid.body.payment.id, "success");
  const tooLate = await applyCode(late.token, late.organizerId, code);
  assert.equal(tooLate.status, 409);
  assert.equal(tooLate.body.code, "REFERRAL_TOO_LATE");
  assert.equal((await getPlans(late.token, late.organizerId)).body.referral.canEnterCode, false);
});
