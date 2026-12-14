import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
const organizerIds: string[] = [];
let addOnId = "";

const get = (path: string, token = adminToken) =>
  fetch(`${baseUrl}${path}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "purchases-list-admin-login" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  });
  adminToken = (await login.json()).token as string;
  const org = await bootstrapOrganizer(baseUrl, "purchases-list", Date.now());
  organizerIds.push(org.organizerId);
  const addOn = await prisma.addOnPurchase.create({
    data: {
      organizerId: org.organizerId, kind: "SEAT", planCode: "free", packs: 1, quantityAdded: 1, unitPrice: 499, amount: 499,
      purchasedByUserId: org.userId, status: "paid", paidAt: new Date(),
    },
  });
  addOnId = addOn.id;
});

after(async () => {
  await prisma.addOnPurchase.deleteMany({ where: { id: addOnId } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("the platform-wide purchase list can show only add-ons, only plans, or both", async () => {
  assert.equal((await get("/api/platform/plan-purchases", "")).status, 401);

  const addOns = await get("/api/platform/plan-purchases?kind=add_on&pageSize=100");
  assert.equal(addOns.status, 200);
  assert.ok(addOns.body.purchases.every((p: { isAddOn?: boolean }) => p.isAddOn === true));
  assert.ok(addOns.body.purchases.some((p: { id: string }) => p.id === addOnId));

  const plans = await get("/api/platform/plan-purchases?kind=plan&pageSize=100");
  assert.equal(plans.status, 200);
  assert.ok(plans.body.purchases.every((p: { isAddOn?: boolean }) => !p.isAddOn));
  assert.ok(!plans.body.purchases.some((p: { id: string }) => p.id === addOnId));

  const both = await get("/api/platform/plan-purchases?pageSize=100");
  assert.equal(both.body.total, plans.body.total + addOns.body.total);

  assert.equal((await get("/api/platform/plan-purchases?kind=nonsense")).status, 400);
});
