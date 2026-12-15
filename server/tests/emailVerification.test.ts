import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { EMAIL_CODE_TTL_MS, hashEmailCode } from "../src/lib/emailLoginCode";

// Password sign-ups start unverified; a 6-digit code mailed to the address proves it. Verification
// never blocks buying or booking, so the account works the same before and after.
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

async function signUp(label: string) {
  const email = `verify-${label}-${ts}@example.com`;
  emails.push(email);
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { ...json, "X-Test-Rate-Limit-Key": `ev-${label}-${ts}` },
    body: JSON.stringify({ email, password: "Str0ng!Passw0rd#1", fullName: "Verify Me", userType: "visitor", acceptedTerms: true }),
  });
  assert.equal(res.status, 201, await res.clone().text());
  const body = await res.json() as { token: string; user: { emailVerified: boolean } };
  return { email, token: body.token, signupUser: body.user };
}

async function plantCode(address: string, code = "654321") {
  await prisma.emailLoginCode.updateMany({ where: { email: address, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.emailLoginCode.create({ data: { email: address, codeHash: hashEmailCode(address, code), expiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MS) } });
}

const call = (path: string, token: string | null, key: string, body?: unknown) =>
  fetch(`${baseUrl}/api/auth/${path}`, {
    method: "POST",
    headers: { ...json, "X-Test-Rate-Limit-Key": key, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });

test("a password sign-up is unverified until the mailed code is entered", async () => {
  const { email, token, signupUser } = await signUp("flow");
  assert.equal(signupUser.emailVerified, false);

  const sent = await call("verify-email/send", token, `ev-flow-send-${ts}`);
  assert.equal(sent.status, 202, await sent.clone().text());
  assert.equal(await prisma.emailLoginCode.count({ where: { email, usedAt: null } }), 1);
  // Asking again straight away is throttled.
  assert.equal((await call("verify-email/send", token, `ev-flow-send-${ts}`)).status, 429);

  await plantCode(email);
  const wrong = await call("verify-email", token, `ev-flow-v-${ts}`, { code: "000000" });
  assert.equal(wrong.status, 400);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { email } })).emailVerifiedAt, null);

  const ok = await call("verify-email", token, `ev-flow-v-${ts}`, { code: "654321" });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(((await ok.json()) as { user: { emailVerified: boolean } }).user.emailVerified, true);
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { email } })).emailVerifiedAt);

  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(((await me.json()) as { user: { emailVerified: boolean } }).user.emailVerified, true);

  // Already verified: no new mail, no error.
  const again = await call("verify-email/send", token, `ev-flow-again-${ts}`);
  assert.equal(again.status, 200);
  assert.equal(((await again.json()) as { verified: boolean }).verified, true);
});

test("verification needs sign-in and a code for your own address, not someone else's", async () => {
  assert.equal((await call("verify-email", null, `ev-anon-${ts}`, { code: "123456" })).status, 401);
  assert.equal((await call("verify-email/send", null, `ev-anon2-${ts}`)).status, 401);

  const a = await signUp("owner-a");
  const b = await signUp("owner-b");
  await plantCode(b.email, "111111");
  // A holds B's code but it only ever checks against A's own address.
  const res = await call("verify-email", a.token, `ev-cross-${ts}`, { code: "111111" });
  assert.equal(res.status, 400);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { email: a.email } })).emailVerifiedAt, null);
  assert.equal((await call("verify-email", a.token, `ev-bad-${ts}`, { code: "abc" })).status, 400);
});

test("signing in by email code counts as verified, and so does a completed password reset", async () => {
  const { email } = await signUp("reset");
  const token = "r".repeat(48);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const { hashResetToken } = await import("../src/lib/passwordReset");
  await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashResetToken(token), expiresAt: new Date(Date.now() + 600_000) } });
  const reset = await call("reset-password", null, `ev-reset-${ts}`, { token, password: "An0ther!Strong#Pass2" });
  assert.equal(reset.status, 200, await reset.clone().text());
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { email } })).emailVerifiedAt);
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });

  const guest = `verify-guest-${ts}@example.com`;
  emails.push(guest);
  await plantCode(guest, "222222");
  const login = await call("email-code/verify", null, `ev-guest-${ts}`, { email: guest, code: "222222", fullName: "Guest", acceptedTerms: true });
  assert.equal(login.status, 201, await login.clone().text());
  assert.equal(((await login.json()) as { user: { emailVerified: boolean } }).user.emailVerified, true);
});
