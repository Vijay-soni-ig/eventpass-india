import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

// Super admin account management: grant, remove, and reset 2FA, each behind the caller's password and a reason.
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.userRecoveryCode.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("platformAdmins cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });
const call = (token: string, method: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, { method, headers: auth(token), body: body === undefined ? undefined : JSON.stringify(body) });
const PASSWORD = "DevPassword123!";

async function signup(label: string, verified = true) {
  const email = `pa-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `pa:${email}` },
    body: JSON.stringify({ email, password: PASSWORD, fullName: `PA ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  if (verified) await prisma.user.update({ where: { id: body.user.id }, data: { emailVerifiedAt: new Date() } });
  return { token: body.token, id: body.user.id, email };
}

test("an admin can grant admin access only with their password, a reason, and a verified existing account", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const visitor = await signup("grant");
  const unverified = await signup("unverified", false);

  assert.equal((await call(visitor.token, "GET", "/api/platform/admins")).status, 403, "non-admins can't even list");
  assert.equal((await call(visitor.token, "POST", "/api/platform/admins", { email: visitor.email, password: PASSWORD, reason: "self promote" })).status, 403);
  assert.equal((await call(admin, "POST", "/api/platform/admins", { email: visitor.email, password: "wrong-password", reason: "adding support lead" })).status, 401);
  assert.equal((await call(admin, "POST", "/api/platform/admins", { email: visitor.email, password: PASSWORD, reason: "no" })).status, 400);
  assert.equal((await call(admin, "POST", "/api/platform/admins", { email: unverified.email, password: PASSWORD, reason: "adding second admin" })).status, 409);
  assert.equal((await call(admin, "POST", "/api/platform/admins", { email: `nobody-${ts}@example.com`, password: PASSWORD, reason: "adding second admin" })).status, 404);

  const granted = await call(admin, "POST", "/api/platform/admins", { email: visitor.email, password: PASSWORD, reason: "Second admin for launch" });
  assert.equal(granted.status, 201, await granted.clone().text());
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: visitor.id } })).platformRole, "super_admin");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.admin_granted", entityId: visitor.id } }));
  assert.equal((await call(admin, "POST", "/api/platform/admins", { email: visitor.email, password: PASSWORD, reason: "again please" })).status, 409, "already an admin");

  const list = await (await call(admin, "GET", "/api/platform/admins")).json() as { admins: Array<{ id: string; isYou: boolean }> };
  assert.ok(list.admins.some((a) => a.id === visitor.id && !a.isYou));
  assert.ok(list.admins.some((a) => a.isYou));
});

test("reset 2FA and remove: not yourself, sessions end, the last admin stays", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const adminRow = await prisma.user.findUniqueOrThrow({ where: { email: "platform.admin@eventpass.test" } });
  const second = await signup("second");
  await prisma.user.update({ where: { id: second.id }, data: { platformRole: "super_admin", twoFactorEnabledAt: new Date(), twoFactorSecretEnc: "x" } });
  await prisma.userRecoveryCode.create({ data: { userId: second.id, codeHash: "h" } });

  assert.equal((await call(admin, "POST", `/api/platform/admins/${adminRow.id}/reset-2fa`, { password: PASSWORD, reason: "reset myself" })).status, 409);
  assert.equal((await call(admin, "POST", `/api/platform/admins/${adminRow.id}/remove`, { password: PASSWORD, reason: "remove myself" })).status, 409);

  const reset = await call(admin, "POST", `/api/platform/admins/${second.id}/reset-2fa`, { password: PASSWORD, reason: "Lost phone and recovery codes" });
  assert.equal(reset.status, 200, await reset.clone().text());
  const after = await prisma.user.findUniqueOrThrow({ where: { id: second.id } });
  assert.equal(after.twoFactorEnabledAt, null);
  assert.equal(await prisma.userRecoveryCode.count({ where: { userId: second.id } }), 0);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.admin_two_factor_reset", entityId: second.id } }));
  assert.equal((await call(second.token, "GET", "/api/platform/admins")).status, 401, "their old session was ended");

  const removed = await call(admin, "POST", `/api/platform/admins/${second.id}/remove`, { password: PASSWORD, reason: "No longer on the team" });
  assert.equal(removed.status, 200, await removed.clone().text());
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: second.id } })).platformRole, null);
  assert.equal((await call(admin, "POST", `/api/platform/admins/${second.id}/remove`, { password: PASSWORD, reason: "remove again" })).status, 404);
});

test("support and finance staff: can read, can change only their own area, cannot manage admins or settings", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const support = await signup("support");
  const finance = await signup("finance");
  for (const [who, role] of [[support, "support"], [finance, "finance"]] as const) {
    const granted = await call(admin, "POST", "/api/platform/admins", { email: who.email, password: PASSWORD, reason: `Give ${role} access`, role });
    assert.equal(granted.status, 201, await granted.clone().text());
  }
  const s = (await login(baseUrl, support.email)) ;
  const f = (await login(baseUrl, finance.email));

  // Reads: both can open the dashboard; each is kept out of the other's private areas.
  assert.equal((await call(s, "GET", "/api/platform/dashboard")).status, 200);
  assert.equal((await call(f, "GET", "/api/platform/dashboard")).status, 200);
  assert.equal((await call(s, "GET", "/api/platform/support")).status, 200);
  assert.equal((await call(f, "GET", "/api/platform/support")).status, 403, "finance does not see support tickets");
  assert.equal((await call(f, "GET", "/api/platform/money/issues")).status, 200);
  assert.equal((await call(s, "GET", "/api/platform/money/issues")).status, 403, "support does not see money");
  assert.equal((await call(s, "GET", "/api/platform/payouts")).status, 403);
  // Changes: only inside their own area.
  assert.equal((await call(s, "PATCH", "/api/platform/settings", { platformName: "Hacked" })).status, 403);
  assert.equal((await call(f, "PATCH", "/api/platform/settings", { platformName: "Hacked" })).status, 403);
  assert.equal((await call(s, "PATCH", "/api/platform/organizers/anything/suspend", { suspended: true, reason: "support tries it" })).status, 403);
  assert.equal((await call(f, "PATCH", "/api/platform/organizers/anything/kyc", { verified: true, reason: "finance tries it" })).status, 403);
  assert.equal((await call(s, "POST", "/api/platform/money/payments/x/refund", { reasonNote: "support refund", idempotencyKey: "k" })).status, 403);
  // Neither can manage admins, even themselves.
  assert.equal((await call(s, "GET", "/api/platform/admins")).status, 403);
  assert.equal((await call(f, "POST", "/api/platform/admins", { email: support.email, password: PASSWORD, reason: "promote myself", role: "super_admin" })).status, 403);

  // Role change: full admin only, ends sessions, and the last full admin can't be demoted.
  const changed = await call(admin, "POST", `/api/platform/admins/${support.id}/role`, { password: PASSWORD, reason: "Moving to finance", role: "finance" });
  assert.equal(changed.status, 200, await changed.clone().text());
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: support.id } })).platformRole, "finance");
  assert.equal((await call(s, "GET", "/api/platform/dashboard")).status, 401, "old session ended");
  const adminRow = await prisma.user.findUniqueOrThrow({ where: { email: "platform.admin@eventpass.test" } });
  assert.equal((await call(admin, "POST", `/api/platform/admins/${adminRow.id}/role`, { password: PASSWORD, reason: "demote myself", role: "support" })).status, 409, "not yourself");
});
