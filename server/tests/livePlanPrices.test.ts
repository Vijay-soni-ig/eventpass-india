import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
const organizerIds: string[] = [];
const ts = Date.now();
let originalPlan: { price: unknown; attendeePerEventLimit: number | null };
let originalSeat: { price: unknown; packSize: number; maxTotal: number | null; maxPacks: number | null };

const call = (method: string, path: string, token?: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `live-prices-${Math.random()}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "live-prices-admin-login" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  });
  adminToken = (await login.json()).token as string;
  originalPlan = await prisma.plan.findUniqueOrThrow({ where: { code: "basic" } });
  originalSeat = await prisma.addOnRate.findUniqueOrThrow({ where: { planCode_kind: { planCode: "free", kind: "SEAT" } } });
});

after(async () => {
  await prisma.plan.update({ where: { code: "basic" }, data: { price: originalPlan.price as never, attendeePerEventLimit: originalPlan.attendeePerEventLimit } });
  await prisma.addOnRate.update({
    where: { planCode_kind: { planCode: "free", kind: "SEAT" } },
    data: { price: originalSeat.price as never, packSize: originalSeat.packSize, maxTotal: originalSeat.maxTotal, maxPacks: originalSeat.maxPacks },
  });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("the public plan list needs no login and carries prices, limits and add-on rates", async () => {
  const res = await call("GET", "/api/pricing/plans");
  assert.equal(res.status, 200);
  const basic = res.body.plans.find((p: { code: string }) => p.code === "basic");
  assert.equal(basic.price, 4999);
  assert.equal(basic.attendeePerEventLimit, 1000);
  assert.ok(res.body.addOnRates.some((r: { planCode: string; kind: string }) => r.planCode === "free" && r.kind === "SEAT"));
  // Nothing internal leaks.
  assert.equal(basic.id, undefined);
  assert.equal(basic.subscriberCount, undefined);
});

test("a price or limit an admin changes shows on the public list straight away", async () => {
  const edit = await call("PATCH", "/api/platform/plan-catalogue/plan-basic", adminToken, { price: 5499, attendeePerEventLimit: 1200 });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(edit.body.plan.attendeePerEventLimit, 1200);
  const res = await call("GET", "/api/pricing/plans");
  const basic = res.body.plans.find((p: { code: string }) => p.code === "basic");
  assert.equal(basic.price, 5499);
  assert.equal(basic.attendeePerEventLimit, 1200);
});

test("add-on rates: admins can edit them, input is checked, and the organizer's offer follows", async () => {
  const list = await call("GET", "/api/platform/plan-catalogue/add-on-rates", adminToken);
  assert.equal(list.status, 200);
  assert.equal(list.body.rates.length >= 20, true);
  const seat = list.body.rates.find((r: { planCode: string; kind: string }) => r.planCode === "free" && r.kind === "SEAT");

  assert.equal((await call("GET", "/api/platform/plan-catalogue/add-on-rates")).status, 401);
  assert.equal((await call("PATCH", `/api/platform/plan-catalogue/add-on-rates/${seat.id}`, adminToken, { price: -5 })).status, 400);
  assert.equal((await call("PATCH", `/api/platform/plan-catalogue/add-on-rates/${seat.id}`, adminToken, { packSize: 0 })).status, 400);
  assert.equal((await call("PATCH", `/api/platform/plan-catalogue/add-on-rates/${seat.id}`, adminToken, {})).status, 400);
  assert.equal((await call("PATCH", "/api/platform/plan-catalogue/add-on-rates/nope", adminToken, { price: 1 })).status, 404);

  const org = await bootstrapOrganizer(baseUrl, "live-prices", ts);
  organizerIds.push(org.organizerId);
  const before = await call("GET", `/api/organizer/subscription/${org.organizerId}/add-ons`, org.token);
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.offers.find((o: { kind: string }) => o.kind === "SEAT").unitPrice, 499);

  const edit = await call("PATCH", `/api/platform/plan-catalogue/add-on-rates/${seat.id}`, adminToken, { price: 649 });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));

  const after = await call("GET", `/api/organizer/subscription/${org.organizerId}/add-ons`, org.token);
  assert.equal(after.body.offers.find((o: { kind: string }) => o.kind === "SEAT").unitPrice, 649);
  const pub = await call("GET", "/api/pricing/plans");
  assert.equal(pub.body.addOnRates.find((r: { planCode: string; kind: string }) => r.planCode === "free" && r.kind === "SEAT").price, 649);

  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.add_on_rate_updated", entityId: seat.id } }));
});
