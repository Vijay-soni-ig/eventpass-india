import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

// Platform admin > All users: everyone who signed up, including people who never bought anything.
const ts = Date.now();
const PASSWORD = "DevPassword123!";
let baseUrl: string;
let stop: () => Promise<void>;
let admin: string;
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  admin = await login(baseUrl, "platform.admin@eventpass.test");
});

after(async () => {
  try {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("platformUsers cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const call = (token: string, method: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });

async function signup(label: string, extra: Record<string, unknown> = {}) {
  const email = `au-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `au:${email}` },
    body: JSON.stringify({ email, password: PASSWORD, fullName: `AU ${label} ${ts}`, userType: "visitor", ...extra }),
  });
  const body = (await res.json()) as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, id: body.user.id, email };
}

interface Row { id: string; email: string; type: string; status: string; ticketsCount: number; lastLoginAt: string | null }
interface List { users: Row[]; total: number; page: number; pageSize: number; counts: Record<string, number>; newThisWeek: number }
const list = async (query: Record<string, string>, token = admin) => {
  const res = await call(token, "GET", `/api/platform/users?${new URLSearchParams(query)}`);
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as List;
};

test("someone who signed up and never bought a ticket is listed, with when they last logged in", async () => {
  const person = await signup("new", { phone: "+91 90000 31415" });
  const { users, total } = await list({ search: person.email });
  assert.equal(total, 1);
  assert.equal(users[0].id, person.id);
  assert.equal(users[0].type, "visitor");
  assert.equal(users[0].status, "unconfirmed");
  assert.equal(users[0].ticketsCount, 0);
  assert.ok(users[0].lastLoginAt, "signing up counts as the first login");
  assert.deepEqual((await list({ search: `AU NEW ${ts}` })).users.map((u) => u.id), [person.id], "found by name, any letter case");

  const detail = ((await (await call(admin, "GET", `/api/platform/users/${person.id}`)).json()) as { user: Record<string, unknown> & { activity: { action: string }[] } }).user;
  assert.equal(detail.signupMethod, "Email and password");
  assert.equal(detail.hasOrders, false);
  assert.ok(detail.termsAcceptedAt);
  assert.ok(detail.activity.some((a) => a.action === "auth.signup"));
  for (const secret of ["passwordHash", "twoFactorSecret"]) assert.equal(secret in detail, false);
});

test("pages, role counts and filters agree with each other", async () => {
  const mark = `aumany${ts}`;
  const made = await Promise.all(Array.from({ length: 7 }, (_, i) => prisma.user.create({
    data: {
      email: `${mark}-${i}@example.com`, passwordHash: "unused", fullName: `Many ${i}`,
      userType: i < 4 ? "visitor" : i < 6 ? "exhibitor" : "organizer",
      emailVerifiedAt: i % 2 === 0 ? new Date() : null, suspended: i === 2,
      guestSince: i === 1 ? new Date() : null,
      createdAt: i === 0 ? new Date("2001-01-01") : new Date(),
    },
  })));
  const hidden = await prisma.user.create({ data: { email: `${mark}@erased.invalid`, passwordHash: "unused", userType: "visitor" } });
  userIds.push(...made.map((u) => u.id), hidden.id);

  const first = await list({ search: mark, pageSize: "3" });
  assert.equal(first.total, 7, "an erased account is not a person");
  assert.deepEqual(first.counts, { all: 7, visitor: 4, exhibitor: 2, organizer: 1, team: 0 });
  const seen = new Set(first.users.map((u) => u.id));
  for (const page of ["2", "3"]) for (const u of (await list({ search: mark, pageSize: "3", page })).users) seen.add(u.id);
  assert.equal(seen.size, 7, "no one is skipped or repeated between pages");
  assert.equal((await list({ search: mark, pageSize: "3", page: "99" })).page, 3, "a page past the end is the last page");

  const exhibitors = await list({ search: mark, type: "exhibitor" });
  assert.equal(exhibitors.total, 2);
  assert.equal(exhibitors.counts.all, 7, "the tiles keep counting the other roles");
  assert.deepEqual((await list({ search: mark, status: "suspended" })).users.map((u) => u.id), [made[2].id]);
  assert.deepEqual((await list({ search: mark, status: "guest" })).users.map((u) => u.id), [made[1].id]);
  assert.deepEqual((await list({ search: mark, status: "active" })).users.map((u) => u.id).sort(), [made[0].id, made[4].id, made[6].id].sort());
  assert.equal((await list({ search: mark, joined: "7" })).total, 5, "not the old account, and not the guest an organizer added");
  assert.equal((await list({ search: mark, tickets: "none" })).total, 7);
  assert.equal((await list({ search: mark, tickets: "some" })).total, 0);

  assert.equal((await call(admin, "GET", "/api/platform/users?type=king")).status, 400);
  assert.equal((await call(admin, "GET", `/api/platform/users/${hidden.id}`)).status, 404);
  assert.equal((await call(admin, "GET", "/api/platform/users/nobody")).status, 404);
});

test("only platform people see users, only a full administrator exports or changes them", async () => {
  const person = await signup("target");
  const outsider = await signup("outsider");
  const staff = await signup("staff");
  await prisma.user.update({ where: { id: staff.id }, data: { platformRole: "support", emailVerifiedAt: new Date() } });
  for (const [method, path, body] of [
    ["GET", "/api/platform/users"], ["GET", "/api/platform/users/export"], ["GET", `/api/platform/users/${person.id}`],
    ["PATCH", `/api/platform/users/${person.id}/suspend`, { suspended: true, reason: "test reason" }], ["POST", `/api/platform/users/${person.id}/log-out`, {}], ["POST", `/api/platform/users/${person.id}/password-link`, {}],
  ] as [string, string, unknown?][]) {
    assert.equal((await call(outsider.token, method, path, body)).status, 403, `visitor ${method} ${path}`);
    const expected = path.endsWith("/users") || path.endsWith(person.id) ? 200 : 403;
    assert.equal((await call(staff.token, method, path, body)).status, expected, `support ${method} ${path}`);
  }
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: person.id } })).suspended, false);
});

test("the export keeps the filters, is safe to open in a spreadsheet and is in the audit log", async () => {
  const mark = `auexport${ts}`;
  const user = await prisma.user.create({ data: { email: `${mark}@example.com`, passwordHash: "unused", fullName: "=HYPERLINK(1)", userType: "visitor" } });
  userIds.push(user.id);
  const res = await call(admin, "GET", `/api/platform/users/export?search=${mark}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/csv/);
  const lines = (await res.text()).split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /"Name","Email","Phone","Role"/);
  assert.ok(lines[1].includes(mark));
  assert.ok(!/^"?=/.test(lines[1]), lines[1]);
  const logs = await prisma.auditLog.findMany({ where: { action: "platform.users_exported" }, orderBy: { createdAt: "desc" }, take: 1 });
  assert.equal((logs[0].metadata as { count: number }).count, 1);
});

test("suspending needs a reason, logs the person out and blocks login; reactivating lets them back in", async () => {
  const person = await signup("suspend");
  const path = `/api/platform/users/${person.id}/suspend`;
  assert.equal((await call(admin, "PATCH", path, { suspended: true })).status, 400);
  assert.equal((await call(person.token, "GET", "/api/auth/me")).status, 200);
  assert.equal((await call(admin, "PATCH", path, { suspended: true, reason: "Fake account" })).status, 200);
  assert.ok((await call(person.token, "GET", "/api/auth/me")).status >= 400);
  const tryLogin = () => fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `au-l:${person.email}` }, body: JSON.stringify({ email: person.email, password: PASSWORD }) });
  assert.ok((await tryLogin()).status >= 400);
  const row = (await list({ search: person.email })).users[0];
  assert.equal(row.status, "suspended");
  assert.equal((await call(admin, "POST", `/api/platform/users/${person.id}/password-link`, {})).status, 409);

  assert.equal((await call(admin, "PATCH", path, { suspended: false })).status, 200);
  assert.equal((await tryLogin()).status, 200);
  assert.deepEqual(await prisma.user.findUnique({ where: { id: person.id }, select: { suspended: true, suspendedReason: true, suspendedAt: true } }), { suspended: false, suspendedReason: null, suspendedAt: null });
  assert.equal(await prisma.auditLog.count({ where: { entityId: person.id, action: { in: ["platform.user_suspended", "platform.user_reactivated"] } } }), 2);
});

test("an administrator can't be suspended here, so nobody can lock everyone out", async () => {
  const me = await prisma.user.findUniqueOrThrow({ where: { email: "platform.admin@eventpass.test" } });
  assert.equal((await call(admin, "PATCH", `/api/platform/users/${me.id}/suspend`, { suspended: true, reason: "by mistake" })).status, 409);
  assert.equal((await list({ search: me.email })).users[0].type, "team");
});

test("log out everywhere ends the sessions and the password link is not sent twice in a minute", async () => {
  const person = await signup("help");
  assert.equal((await call(admin, "POST", `/api/platform/users/${person.id}/log-out`, {})).status, 200);
  assert.ok((await call(person.token, "GET", "/api/auth/me")).status >= 400);
  await call(admin, "POST", `/api/platform/users/${person.id}/password-link`, {});
  assert.equal(await prisma.passwordResetToken.count({ where: { userId: person.id } }), 1);
  assert.equal((await call(admin, "POST", `/api/platform/users/${person.id}/password-link`, {})).status, 409);
});
