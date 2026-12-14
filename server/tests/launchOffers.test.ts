import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
let organizer: { organizerId: string; token: string };
const organizerIds: string[] = [];
let original: Awaited<ReturnType<typeof prisma.launchOfferSettings.findUniqueOrThrow>>;

const call = (method: string, path: string, token?: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `launch-offers-${Math.random()}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

const quotes = async () => {
  const res = await call("GET", `/api/organizer/subscription/${organizer.organizerId}/plans`, organizer.token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as { plans: Array<{ code: string; listPrice: number; offerPrice: number; offerCode: string | null }>; founding: { slotsLeft: number } };
};
const patch = (body: unknown) => call("PATCH", "/api/platform/plan-catalogue/launch-offers", adminToken, body);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "launch-offers-admin-login" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  });
  adminToken = (await login.json()).token as string;
  original = await prisma.launchOfferSettings.findUniqueOrThrow({ where: { id: "singleton" } });
  organizer = await bootstrapOrganizer(baseUrl, "launch-offers", Date.now());
  organizerIds.push(organizer.organizerId);
});

after(async () => {
  const { id: _id, updatedAt: _u, ...data } = original;
  await prisma.launchOfferSettings.update({ where: { id: "singleton" }, data });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("launch offers need a platform admin and valid values", async () => {
  assert.equal((await call("GET", "/api/platform/plan-catalogue/launch-offers")).status, 401);
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ foundingDiscountPercent: 0 })).status, 400);
  assert.equal((await patch({ foundingDiscountPercent: 95 })).status, 400);
  assert.equal((await patch({ foundingSlotLimit: -1 })).status, 400);
  assert.equal((await patch({ annualLaunchDeadline: "tomorrow" })).status, 400);
  const get = await call("GET", "/api/platform/plan-catalogue/launch-offers", adminToken);
  assert.equal(get.status, 200);
  assert.equal(get.body.offers.foundingDiscountPercent, 50);
});

test("the founding discount percent an admin sets is what organizers are quoted", async () => {
  const before = (await quotes()).plans.find((p) => p.code === "starter")!;
  assert.equal(before.offerCode, "founding_half_price");
  assert.equal(before.offerPrice, before.listPrice / 2);

  assert.equal((await patch({ foundingDiscountPercent: 30 })).status, 200);
  const after = (await quotes()).plans.find((p) => p.code === "starter")!;
  assert.equal(after.offerPrice, Math.round(after.listPrice * 0.7 * 100) / 100);

  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.launch_offers_updated", entityId: "singleton" } }));
});

test("the first free Growth event, the annual launch price and the whole founding offer can each be switched off", async () => {
  assert.equal((await patch({ foundingDiscountPercent: 50, firstGrowthFree: false })).status, 200);
  const growth = (await quotes()).plans.find((p) => p.code === "growth")!;
  assert.equal(growth.offerCode, "founding_half_price");

  const annualOn = (await quotes()).plans.find((p) => p.code === "growth_annual")!;
  assert.equal(annualOn.offerCode, "launch_annual");
  assert.equal((await patch({ annualLaunchPrice: null })).status, 200);
  const annualOff = (await quotes()).plans.find((p) => p.code === "growth_annual")!;
  assert.equal(annualOff.offerCode, null);
  assert.equal(annualOff.offerPrice, annualOff.listPrice);

  assert.equal((await patch({ foundingEnabled: false })).status, 200);
  const off = await quotes();
  assert.equal(off.founding.slotsLeft, 0);
  const starter = off.plans.find((p) => p.code === "starter")!;
  assert.equal(starter.offerCode, null);
  assert.equal(starter.offerPrice, starter.listPrice);
});

test("the public plan list carries the offers so the Pricing page can quote them", async () => {
  assert.equal((await patch({ foundingEnabled: true, foundingSlotLimit: 40, foundingDiscountPercent: 25, foundingDiscountMonths: 12, annualLaunchPrice: 120000, annualLaunchDeadline: "2099-01-01T00:00:00.000Z" })).status, 200);
  const res = await call("GET", "/api/pricing/plans");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.launchOffers.founding, { slotLimit: 40, discountPercent: 25, discountMonths: 12, firstGrowthFree: false });
  assert.equal(res.body.launchOffers.annual.price, 120000);

  assert.equal((await patch({ foundingEnabled: false, annualLaunchPrice: null })).status, 200);
  const off = await call("GET", "/api/pricing/plans");
  assert.equal(off.body.launchOffers.founding, null);
  assert.equal(off.body.launchOffers.annual, null);
});
