import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { hashEmailCode } from "../src/lib/emailLoginCode";

const ts = Date.now();
const PASSWORD = "TestPassword123!";
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const emails: string[] = [];

const json = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function signup(label: string) {
  const email = `change-email-${label}-${ts}@example.com`;
  emails.push(email);
  const response = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `change-email-${label}-${ts}` },
    body: JSON.stringify({ email, password: PASSWORD, fullName: `Change Email ${label}`, userType: "visitor" }),
  });
  assert.equal(response.status, 201, await response.clone().text());
  const body = await response.json() as { token: string; user: { id: string } };
  userIds.push(body.user.id);
  return { email, token: body.token, id: body.user.id };
}

async function plantCode(email: string, code = "123456") {
  await prisma.emailLoginCode.create({ data: { email, codeHash: hashEmailCode(email, code), expiresAt: new Date(Date.now() + 600_000) } });
}

const post = (path: string, token: string, body: unknown, label: string) =>
  fetch(`${baseUrl}${path}`, { method: "POST", headers: { ...json(token), "X-Test-Rate-Limit-Key": `${label}-${ts}` }, body: JSON.stringify(body) });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.emailLoginCode.deleteMany({ where: { email: { in: emails } } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

test("a user changes their email with the password and a code sent to the new address", async () => {
  const user = await signup("ok");
  const newEmail = `change-email-ok-new-${ts}@example.com`;
  emails.push(newEmail);

  const send = await post("/api/auth/change-email/send", user.token, { newEmail, password: PASSWORD }, "ce-send");
  assert.equal(send.status, 202, await send.clone().text());

  await plantCode(newEmail);
  const wrongCode = await post("/api/auth/change-email", user.token, { newEmail, password: PASSWORD, code: "000000" }, "ce-wrong");
  assert.equal(wrongCode.status, 400);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email, user.email);

  // A second device signed in to the same account before the change.
  const otherLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `ce-login-${ts}` },
    body: JSON.stringify({ email: user.email, password: PASSWORD }),
  });
  assert.equal(otherLogin.status, 200, await otherLogin.clone().text());
  const otherToken = (await otherLogin.json() as { token: string }).token;
  const meWith = (token: string) => fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await meWith(otherToken)).status, 200);

  const done = await post("/api/auth/change-email", user.token, { newEmail, password: PASSWORD, code: "123456" }, "ce-done");
  assert.equal(done.status, 200, await done.clone().text());
  assert.equal((await meWith(otherToken)).status, 401, "other sessions end when the email changes");
  assert.equal((await meWith(user.token)).status, 200, "the session that made the change stays signed in");
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(row.email, newEmail);
  assert.ok(row.emailVerifiedAt);
  assert.equal(await prisma.auditLog.count({ where: { actorUserId: user.id, action: "auth.email_changed" } }), 1);

  // The code is single use.
  const replay = await post("/api/auth/change-email", user.token, { newEmail, password: PASSWORD, code: "123456" }, "ce-replay");
  assert.notEqual(replay.status, 200);
});

test("the wrong password, an address already in use and an admin account are all refused", async () => {
  const user = await signup("refuse");
  const other = await signup("taken");

  const badPassword = await post("/api/auth/change-email/send", user.token, { newEmail: `fresh-${ts}@example.com`, password: "WrongPassword123!" }, "ce-bad");
  assert.equal(badPassword.status, 401);

  const taken = await post("/api/auth/change-email/send", user.token, { newEmail: other.email.toUpperCase(), password: PASSWORD }, "ce-taken");
  assert.equal(taken.status, 409);

  await plantCode(other.email);
  const stolen = await post("/api/auth/change-email", user.token, { newEmail: other.email, password: PASSWORD, code: "123456" }, "ce-stolen");
  assert.equal(stolen.status, 409);

  await prisma.user.update({ where: { id: user.id }, data: { platformRole: "super_admin" } });
  const admin = await post("/api/auth/change-email/send", user.token, { newEmail: `admin-${ts}@example.com`, password: PASSWORD }, "ce-admin");
  assert.equal(admin.status, 403);
});

test("changing email needs a signed-in user", async () => {
  const response = await fetch(`${baseUrl}/api/auth/change-email/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ newEmail: "a@example.com", password: "x" }),
  });
  assert.equal(response.status, 401);
});
