import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { startTestServer } from "./helpers/testServer";
import { prisma } from "../src/lib/prisma";
import { hashResetToken } from "../src/lib/passwordReset";

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

const PASSWORD = "TestPassword123!";
const NEW_PASSWORD = "BrandNewPassword456#";
let counter = 0;

function post(path: string, body: unknown, token?: string) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // Each call gets its own bucket so the auth rate limiter never interferes.
      "X-Test-Rate-Limit-Key": `pwreset-${Date.now()}-${counter++}`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function signup(email: string, extra: Record<string, unknown> = {}) {
  const response = await post("/api/auth/signup", { email, password: PASSWORD, fullName: "Reset Tester", userType: "visitor", ...extra });
  assert.equal(response.status, 201);
  return (await response.json()) as { token: string; user: { id: string } };
}

async function issueToken(userId: string, overrides: { expiresAt?: Date; usedAt?: Date } = {}) {
  const token = randomBytes(32).toString("hex");
  await prisma.passwordResetToken.create({
    data: {
      userId,
      tokenHash: hashResetToken(token),
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
      usedAt: overrides.usedAt ?? null,
    },
  });
  return token;
}

test("forgot-password answers identically for known and unknown emails (no account enumeration)", async () => {
  const email = `pwreset-known-${Date.now()}@example.com`;
  await signup(email);

  const known = await post("/api/auth/forgot-password", { email });
  const unknown = await post("/api/auth/forgot-password", { email: `pwreset-nobody-${Date.now()}@example.com` });

  assert.equal(known.status, 200);
  assert.equal(unknown.status, 200);
  assert.deepEqual(await known.json(), await unknown.json());
});

test("forgot-password rejects a malformed email", async () => {
  const response = await post("/api/auth/forgot-password", { email: "not-an-email" });
  assert.equal(response.status, 400);
});

test("a valid reset token changes the password, signs out old sessions, and works only once", async () => {
  const email = `pwreset-flow-${Date.now()}@example.com`;
  const { token: oldSession, user } = await signup(email);
  const resetToken = await issueToken(user.id);

  const reset = await post("/api/auth/reset-password", { token: resetToken, password: NEW_PASSWORD });
  assert.equal(reset.status, 200);

  const oldSessionCheck = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${oldSession}` } });
  assert.equal(oldSessionCheck.status, 401, "existing sessions must be revoked after a reset");

  const loginNew = await post("/api/auth/login", { email, password: NEW_PASSWORD });
  assert.equal(loginNew.status, 200);
  const loginOld = await post("/api/auth/login", { email, password: PASSWORD });
  assert.equal(loginOld.status, 401);

  const replay = await post("/api/auth/reset-password", { token: resetToken, password: "AnotherPassword789$" });
  assert.equal(replay.status, 400, "a reset token must be single-use");
});

test("expired, unknown and weak-password resets are rejected", async () => {
  const { user } = await signup(`pwreset-bad-${Date.now()}@example.com`);

  const expired = await issueToken(user.id, { expiresAt: new Date(Date.now() - 1000) });
  assert.equal((await post("/api/auth/reset-password", { token: expired, password: NEW_PASSWORD })).status, 400);

  const unknown = randomBytes(32).toString("hex");
  assert.equal((await post("/api/auth/reset-password", { token: unknown, password: NEW_PASSWORD })).status, 400);

  const valid = await issueToken(user.id);
  assert.equal((await post("/api/auth/reset-password", { token: valid, password: "short" })).status, 400);
  // A rejected weak password must not burn the token.
  assert.equal((await post("/api/auth/reset-password", { token: valid, password: NEW_PASSWORD })).status, 200);
});

test("only the newest reset link works after a second request", async () => {
  const email = `pwreset-newest-${Date.now()}@example.com`;
  const { user } = await signup(email);
  const first = await issueToken(user.id);
  // Simulate requestPasswordReset() superseding earlier links.
  await prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
  const second = await issueToken(user.id);

  assert.equal((await post("/api/auth/reset-password", { token: first, password: NEW_PASSWORD })).status, 400);
  assert.equal((await post("/api/auth/reset-password", { token: second, password: NEW_PASSWORD })).status, 200);
});

test("exhibitor signup stores phone, terms consent and seeds the business name", async () => {
  const email = `pwreset-exhibitor-${Date.now()}@example.com`;
  const { token, user } = await signup(email, {
    userType: "exhibitor",
    phone: "+91 98765 43210",
    companyName: "ABC Enterprises Pvt. Ltd.",
    acceptedTerms: true,
  });
  assert.ok(token);

  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(row.phone, "+91 98765 43210");
  assert.ok(row.termsAcceptedAt, "terms acceptance time should be recorded");

  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: user.id } });
  assert.equal(business.companyName, "ABC Enterprises Pvt. Ltd.");
  const membership = await prisma.exhibitorMembership.findFirst({ where: { userId: user.id, exhibitorBusinessId: business.id } });
  assert.equal(membership?.role, "owner");
});

test("signup rejects a phone number with invalid characters", async () => {
  const response = await post("/api/auth/signup", {
    email: `pwreset-badphone-${Date.now()}@example.com`,
    password: PASSWORD,
    fullName: "Bad Phone",
    userType: "visitor",
    phone: "call me maybe",
  });
  assert.equal(response.status, 400);
});
