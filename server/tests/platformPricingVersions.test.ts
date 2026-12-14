import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
let originalActiveIds: string[] = [];
const createdIds: string[] = [];

const call = (method: string, path: string, body?: unknown, token = adminToken) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "platform-pricing-admin-login" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  });
  adminToken = (await login.json()).token as string;
  originalActiveIds = (await prisma.pricingVersion.findMany({ where: { active: true }, select: { id: true } })).map((v) => v.id);
});

after(async () => {
  // Restore the rules that were in effect before the test, and drop test versions nothing references.
  await prisma.pricingVersion.updateMany({ where: { id: { in: originalActiveIds } }, data: { active: true } });
  await prisma.pricingVersion.updateMany({ where: { id: { in: createdIds } }, data: { active: false } });
  for (const id of createdIds) {
    if ((await prisma.payment.count({ where: { pricingVersionId: id } })) === 0) await prisma.pricingVersion.delete({ where: { id } });
  }
  await stop();
  await prisma.$disconnect();
});

test("pricing versions are platform-admin only", async () => {
  assert.equal((await call("GET", "/api/platform/pricing-versions", undefined, "")).status, 401);
});

test("publishing new fees creates a version, retires the old ones and is audited", async () => {
  const bad = await call("POST", "/api/platform/pricing-versions", { platformFeeType: "percentage", feePaidBy: "organizer", taxMode: "none" });
  assert.equal(bad.status, 400);
  const badTax = await call("POST", "/api/platform/pricing-versions", { platformFeeType: "none", feePaidBy: "organizer", taxMode: "configured" });
  assert.equal(badTax.status, 400);
  const overHundred = await call("POST", "/api/platform/pricing-versions", { platformFeeType: "percentage", platformFeePercent: 120, feePaidBy: "organizer", taxMode: "none" });
  assert.equal(overHundred.status, 400);

  // Starting to charge needs the admin to confirm the legal pages were updated.
  const unconfirmed = await call("POST", "/api/platform/pricing-versions", { platformFeeType: "percentage", platformFeePercent: 2, feePaidBy: "organizer", taxMode: "none" });
  assert.equal(unconfirmed.status, 400);
  assert.match(unconfirmed.body.error, /Terms of Service/);

  const ok = await call("POST", "/api/platform/pricing-versions", {
    acknowledgedPublicTerms: true,
    description: "Test fees",
    platformFeeType: "percentage_plus_fixed",
    platformFeePercent: 3.5,
    platformFeeFixedAmount: 5,
    feePaidBy: "attendee",
    processingFeePercent: 2.36,
    taxMode: "configured",
    taxPercent: 18,
    taxBasis: "base_plus_fee",
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  createdIds.push(ok.body.version.id);

  const list = await call("GET", "/api/platform/pricing-versions");
  assert.equal(list.status, 200);
  assert.equal(list.body.currentId, ok.body.version.id);
  const active = list.body.versions.filter((v: { active: boolean }) => v.active);
  assert.equal(active.length, 1);
  assert.equal(active[0].platformFeePercent, 3.5);

  // The public plan list now carries the fee, so pages stop saying 0%.
  const pub = await call("GET", "/api/pricing/plans", "");
  assert.equal(pub.body.commission.feePercent, 3.5);
  assert.equal(pub.body.commission.paidBy, "attendee");

  const audit = await prisma.auditLog.findFirst({ where: { action: "platform.pricing_version_published", entityId: ok.body.version.id } });
  assert.ok(audit);
});
