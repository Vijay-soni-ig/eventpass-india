import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { EMAIL_CODE_MAX_ATTEMPTS, EMAIL_CODE_TTL_MS, hashEmailCode } from "../src/lib/emailLoginCode";

// Guest checkout (UX review P1 #2): a visitor proves they own an email with a one-time code.
// The code signs them in to a visitor account; it never grants organizer/exhibitor/admin access.
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const emails: string[] = [];
const json = { "Content-Type": "application/json" };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.emailLoginCode.deleteMany({ where: { email: { in: emails } } });
    await prisma.auditLog.deleteMany({ where: { actorUser: { email: { in: emails } } } }).catch(() => undefined);
    await prisma.authSession.deleteMany({ where: { user: { email: { in: emails } } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
  } finally {
    await stop();
  }
});

const email = (label: string) => {
  const value = `guest-${label}-${ts}@example.com`;
  emails.push(value);
  return value;
};

/** The real code is only emailed; tests plant a known one with the same hashing. */
async function plantCode(address: string, code = "123456", overrides: { expiresAt?: Date; attempts?: number } = {}) {
  await prisma.emailLoginCode.updateMany({ where: { email: address, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.emailLoginCode.create({ data: { email: address, codeHash: hashEmailCode(address, code), expiresAt: overrides.expiresAt ?? new Date(Date.now() + EMAIL_CODE_TTL_MS), attempts: overrides.attempts ?? 0 } });
}

const verify = (body: Record<string, unknown>, key: string) =>
  fetch(`${baseUrl}/api/auth/email-code/verify`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": key }, body: JSON.stringify(body) });

test("requesting a code stores only a hash and throttles repeat requests", async () => {
  const address = email("request");
  const first = await fetch(`${baseUrl}/api/auth/email-code`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `gc-req-${ts}` }, body: JSON.stringify({ email: address }) });
  assert.equal(first.status, 202, await first.clone().text());
  const rows = await prisma.emailLoginCode.findMany({ where: { email: address } });
  assert.equal(rows.length, 1);
  assert.match(rows[0].codeHash, /^[0-9a-f]{64}$/);
  const again = await fetch(`${baseUrl}/api/auth/email-code`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `gc-req-${ts}` }, body: JSON.stringify({ email: address }) });
  assert.equal(again.status, 429);
});

test("a new visitor needs name and terms, then a correct code creates a visitor account and session", async () => {
  const address = email("new");
  await plantCode(address);
  const missing = await verify({ email: address, code: "123456" }, `gc-new-${ts}`);
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).code, "EMAIL_CODE_DETAILS_REQUIRED");

  const ok = await verify({ email: address, code: "123456", fullName: "Guest Buyer", acceptedTerms: true }, `gc-new-${ts}`);
  assert.equal(ok.status, 201, await ok.clone().text());
  const body = await ok.json() as { token: string; created: boolean; user: { email: string; userType: string } };
  assert.ok(body.token);
  assert.equal(body.created, true);
  assert.equal(body.user.userType, "visitor");

  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${body.token}` } });
  assert.equal(me.status, 200);

  // Single use: the same code can't sign in twice.
  const replay = await verify({ email: address, code: "123456" }, `gc-new-${ts}`);
  assert.equal(replay.status, 400);
  assert.equal((await replay.json()).code, "EMAIL_CODE_EXPIRED");
});

test("an account made at a ticket counter needs name and terms once, like a new one", async () => {
  const address = email("counter");
  const guest = await prisma.user.create({ data: { email: address, passwordHash: "x", fullName: "Counter", userType: "visitor", guestSince: new Date() } });
  await plantCode(address);
  const missing = await verify({ email: address, code: "123456" }, `gc-counter-${ts}`);
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).code, "EMAIL_CODE_DETAILS_REQUIRED");
  const opened = await verify({ email: address, code: "123456", fullName: "Counter Person", acceptedTerms: true }, `gc-counter-${ts}`);
  assert.ok(opened.ok, await opened.clone().text());
  const row = await prisma.user.findUniqueOrThrow({ where: { id: guest.id } });
  assert.ok(row.termsAcceptedAt && row.emailVerifiedAt);
  assert.equal(row.guestSince, null);
  assert.equal(await prisma.consentRecord.count({ where: { userId: guest.id, source: "guest_account_opened" } }), 1);
});

test("an existing visitor signs in with a code; wrong, expired and locked codes are refused", async () => {
  const address = email("existing");
  await plantCode(address);
  await verify({ email: address, code: "123456", fullName: "Repeat Visitor", acceptedTerms: true }, `gc-ex-${ts}`);

  await plantCode(address, "654321");
  const wrong = await verify({ email: address, code: "000000" }, `gc-ex-${ts}`);
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).code, "EMAIL_CODE_INVALID");
  const right = await verify({ email: address, code: "654321" }, `gc-ex-${ts}`);
  assert.equal(right.status, 200, await right.clone().text());
  assert.equal((await right.json()).created, false);

  await plantCode(address, "111111", { expiresAt: new Date(Date.now() - 1000) });
  const expired = await verify({ email: address, code: "111111" }, `gc-ex-${ts}`);
  assert.equal((await expired.json()).code, "EMAIL_CODE_EXPIRED");

  await plantCode(address, "222222", { attempts: EMAIL_CODE_MAX_ATTEMPTS });
  const locked = await verify({ email: address, code: "222222" }, `gc-ex-${ts}`);
  assert.equal((await locked.json()).code, "EMAIL_CODE_LOCKED", "even the right code is refused once locked");
});

test("five wrong guesses lock the code", async () => {
  const address = email("bruteforce");
  await plantCode(address, "999999");
  for (let i = 0; i < EMAIL_CODE_MAX_ATTEMPTS; i += 1) {
    const res = await verify({ email: address, code: String(100000 + i), fullName: "X", acceptedTerms: true }, `gc-bf-${ts}`);
    assert.equal(res.status, 400);
  }
  const right = await verify({ email: address, code: "999999", fullName: "X", acceptedTerms: true }, `gc-bf-${ts}`);
  assert.equal(right.status, 400);
  assert.equal((await right.json()).code, "EMAIL_CODE_LOCKED");
  assert.equal(await prisma.user.count({ where: { email: address } }), 0);
});

test("organizer and exhibitor accounts can't be opened with an email code", async () => {
  const address = email("organizer");
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { ...json, "X-Test-Rate-Limit-Key": `gc-org-${ts}` },
    body: JSON.stringify({ email: address, password: "TestPassword123!", fullName: "Org", userType: "exhibitor", acceptedTerms: true }),
  });
  assert.equal(signup.status, 201, await signup.clone().text());
  await plantCode(address);
  const res = await verify({ email: address, code: "123456" }, `gc-org-${ts}`);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.code, "EMAIL_CODE_PASSWORD_REQUIRED");
  assert.equal(body.token, undefined);
});

test("a code proves email ownership: an account made earlier without confirming the email loses its old password and sessions", async () => {
  const address = email("preclaim");
  const attackerPassword = "Attack3r!Passw0rd#1";
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `gc-pre-${ts}` },
    body: JSON.stringify({ email: address, password: attackerPassword, fullName: "Pre Claimer", userType: "visitor" }),
  });
  assert.equal(signup.status, 201, await signup.clone().text());
  const attackerToken = (await signup.json()).token as string;
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${attackerToken}` } })).status, 200);

  await plantCode(address);
  const ok = await verify({ email: address, code: "123456" }, `gc-pre-${ts}`);
  assert.equal(ok.status, 200, await ok.clone().text());
  const ownerToken = (await ok.json()).token as string;
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${ownerToken}` } })).status, 200, "the person with the code is signed in");

  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${attackerToken}` } })).status, 401, "the earlier session is ended");
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `gc-pre-login-${ts}` }, body: JSON.stringify({ email: address, password: attackerPassword }) });
  assert.equal(login.status, 401, "the password set before the email was confirmed no longer works");

  // A second code sign-in (now confirmed) leaves things as they are.
  await plantCode(address);
  const again = await verify({ email: address, code: "123456" }, `gc-pre2-${ts}`);
  assert.equal(again.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${ownerToken}` } })).status, 200, "a confirmed account's sessions are not ended");
});
