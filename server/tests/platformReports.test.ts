import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const password = "StrongPassword123!";
const userIds: string[] = [];
let adminToken = "";
let visitorToken = "";

// A quiet window long before any other test data, so counts in it are exact.
const FROM = "2001-03-01T00:00:00.000Z";
const TO = "2001-03-31T23:59:59.999Z";

async function signup(label: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `reports-${label}-${ts}@example.com`, password, fullName: `Reports ${label}`, userType: "visitor" }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return body as { token: string; user: { id: string } };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const admin = await signup("admin");
  await prisma.user.update({ where: { id: admin.user.id }, data: { platformRole: "super_admin" } });
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `reports-admin-${ts}@example.com`, password }),
  });
  adminToken = (await login.json()).token;
  visitorToken = (await signup("visitor")).token;

  // More payments in the window than the old "latest 200" list ever returned.
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const statuses = ["paid", "pending", "failed", "refunded", "cancelled"] as const;
  await prisma.payment.createMany({
    data: Array.from({ length: 205 }, (_, i) => ({
      amount: 100, baseAmount: 100, organizerAmount: 100, provider: "test",
      providerOrderId: `reports-${ts}-${i}`,
      status: i < 201 ? "paid" : statuses[i - 200],
      pricingVersionId: pricingVersion.id,
      createdAt: new Date(Date.parse(FROM) + i * 60_000),
    })),
  });
  await prisma.auditLog.createMany({
    data: [
      { action: "=cmd.ran", entityType: "Test", createdAt: new Date(FROM) },
      { action: "organizer.updated", entityType: "Organizer", createdAt: new Date(FROM) },
      { action: "organizer.suspended", entityType: "Organizer", createdAt: new Date(FROM) },
    ],
  });
});

after(async () => {
  try {
    await prisma.payment.deleteMany({ where: { providerOrderId: { startsWith: `reports-${ts}-` } } });
    await prisma.auditLog.deleteMany({ where: { createdAt: { gte: new Date(FROM), lte: new Date(TO) } } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("platform reports cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const get = (path: string, token = adminToken) => fetch(`${baseUrl}/api/platform/reports${path}`, { headers: { Authorization: `Bearer ${token}` } });
const range = `from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(TO)}`;

test("summary counts every row in the period, past the old list caps", async () => {
  const res = await get(`/summary?${range}`);
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.deepEqual(body.payments, { total: 205, paid: 201, pending: 1, failed: 1, refunded: 1, cancelled: 1 });
  assert.equal(body.activity.total, 3);
  assert.deepEqual(body.activity.byArea[0], { area: "organizer", count: 2 });

  // Platform-wide totals match the database, not a page of it.
  assert.equal(body.organizers.total, await prisma.organizer.count());
  assert.equal(body.organizers.suspended, await prisma.organizer.count({ where: { suspended: true } }));
  assert.equal(body.exhibitors.total, await prisma.exhibitorBusiness.count());
  const visitors = await prisma.user.count({ where: { OR: [{ ticketBookings: { some: {} } }, { eventTicketOrders: { some: {} } }] } });
  assert.equal(body.visitors.total, visitors);
});

test("exports every row in the period as CSV, formulas kept inert", async () => {
  const res = await get(`/payments/export?${range}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/csv/);
  const lines = (await res.text()).replace(/^\uFEFF/, "").trim().split("\n");
  assert.equal(lines.length, 206, "header + 205 payments");
  assert.ok(lines[0].startsWith('"Payment ID"'));

  const activity = await (await get(`/activity/export?${range}`)).text();
  assert.ok(activity.includes(`"'=cmd.ran"`), activity);

  for (const report of ["organizers", "exhibitors", "visitors", "subscriptions"]) {
    const r = await get(`/${report}/export?${range}`);
    assert.equal(r.status, 200, report);
  }
  const audit = await prisma.auditLog.findFirst({ where: { action: "platform.report_exported", metadata: { path: ["report"], equals: "payments" } }, orderBy: { createdAt: "desc" } });
  assert.ok(audit, "an export is audited");
});

test("refuses bad input and anyone who is not a platform admin", async () => {
  assert.equal((await get(`/summary`)).status, 400);
  assert.equal((await get(`/summary?from=${encodeURIComponent(TO)}&to=${encodeURIComponent(FROM)}`)).status, 400);
  assert.equal((await get(`/secrets/export?${range}`)).status, 404);
  assert.equal((await get(`/summary?${range}`, visitorToken)).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/platform/reports/summary?${range}`)).status, 401);
});
