import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import bcrypt from "bcrypt";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { base32Decode, base32Encode, matchTotpStep, totpCode, totpStep } from "../src/lib/totp";
import { decryptSecret, encryptSecret, readChallenge, signChallenge } from "../src/lib/twoFactor";

const ts = Date.now();
const PASSWORD = "AdminPassw0rd!2fa";
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const json = { "Content-Type": "application/json" };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } }).catch(() => undefined);
    await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

async function newAdmin(label: string) {
  const user = await prisma.user.create({
    data: { email: `admin-2fa-${label}-${ts}@example.com`, passwordHash: await bcrypt.hash(PASSWORD, 10), fullName: "Admin Two", userType: "visitor", platformRole: "super_admin", termsAcceptedAt: new Date() },
  });
  userIds.push(user.id);
  return user;
}

const call = (path: string, body: unknown, key: string, token?: string) =>
  fetch(`${baseUrl}/api/auth/${path}`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": key, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

async function passwordLogin(email: string, key: string) {
  const res = await call("login", { email, password: PASSWORD }, key);
  assert.equal(res.status, 200);
  return res.json() as Promise<{ token?: string; twoFactorRequired?: boolean; challengeToken?: string }>;
}

/** Enrols with the app flow and returns the secret plus recovery codes. */
async function enrol(user: { email: string }, key: string) {
  const { token } = await passwordLogin(user.email, key);
  assert.ok(token, "no second factor yet, so a password is enough");
  const setup = await call("2fa/setup", {}, key, token);
  assert.equal(setup.status, 200, await setup.clone().text());
  const { secret, qrDataUrl } = await setup.json() as { secret: string; qrDataUrl: string };
  assert.match(qrDataUrl, /^data:image\/png;base64,/);
  return { token: token!, secret };
}

test("TOTP matches the RFC 6238 test vector and tolerates one step of drift", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(totpCode(secret, 1), "287082"); // RFC 6238, T = 59 s
  assert.equal(base32Decode(secret).toString(), "12345678901234567890");
  const at = 1_700_000_000_000;
  const step = totpStep(at);
  assert.equal(matchTotpStep(secret, totpCode(secret, step), at), step);
  assert.equal(matchTotpStep(secret, totpCode(secret, step - 1), at), step - 1);
  assert.equal(matchTotpStep(secret, totpCode(secret, step - 3), at), null);
  assert.equal(matchTotpStep(secret, "12345", at), null);
});

test("secrets are encrypted at rest and challenges expire and can't be forged", () => {
  const stored = encryptSecret("JBSWY3DPEHPK3PXP");
  assert.ok(!stored.includes("JBSWY3DP"));
  assert.equal(decryptSecret(stored), "JBSWY3DPEHPK3PXP");
  const challenge = signChallenge("user-1", 1_000);
  assert.equal(readChallenge(challenge, 2_000), "user-1");
  assert.equal(readChallenge(challenge, 1_000 + 6 * 60 * 1000), null, "expired");
  const [body, sig] = challenge.split(".");
  const forged = `${Buffer.from("user-2.9999999999999").toString("base64url")}.${sig}`;
  assert.equal(readChallenge(forged), null);
  assert.ok(body);
});

test("enrol, sign in with a code, replay refused, recovery code works once", async () => {
  const admin = await newAdmin("flow");
  const key = `tf-flow-${ts}`;
  const { token, secret } = await enrol(admin, key);

  const wrongEnable = await call("2fa/enable", { code: "000000" }, key, token);
  assert.equal(wrongEnable.status, 401);
  const step = totpStep(Date.now());
  const enable = await call("2fa/enable", { code: totpCode(secret, step) }, key, token);
  assert.equal(enable.status, 200, await enable.clone().text());
  const { recoveryCodes } = await enable.json() as { recoveryCodes: string[] };
  assert.equal(recoveryCodes.length, 8);
  const stored = await prisma.userRecoveryCode.findMany({ where: { userId: admin.id } });
  assert.ok(stored.every((row) => !recoveryCodes.includes(row.codeHash)), "only hashes are stored");

  // The password alone no longer opens a session.
  const first = await passwordLogin(admin.email, key);
  assert.equal(first.twoFactorRequired, true);
  assert.equal(first.token, undefined);

  // The code used to enable is already spent; the next step's code works.
  const replay = await call("login/2fa", { challengeToken: first.challengeToken, code: totpCode(secret, step) }, key);
  assert.equal(replay.status, 401, "same code can't be used twice");
  const good = await call("login/2fa", { challengeToken: first.challengeToken, code: totpCode(secret, step + 1) }, key);
  assert.equal(good.status, 200, await good.clone().text());
  const session = await good.json() as { token: string; user: { twoFactorEnabled: boolean } };
  assert.equal(session.user.twoFactorEnabled, true);
  const me = await fetch(`${baseUrl}/api/platform/dashboard`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(me.status, 200, "the session is a normal admin session");

  // A recovery code signs in once, then is gone.
  const second = await passwordLogin(admin.email, key);
  const viaRecovery = await call("login/2fa", { challengeToken: second.challengeToken, code: recoveryCodes[0] }, key);
  assert.equal(viaRecovery.status, 200, await viaRecovery.clone().text());
  assert.equal(((await viaRecovery.json()) as { usedRecoveryCode: boolean }).usedRecoveryCode, true);
  const third = await passwordLogin(admin.email, key);
  assert.equal((await call("login/2fa", { challengeToken: third.challengeToken, code: recoveryCodes[0] }, key)).status, 401);

  // Turning it off needs the password and a valid code.
  const noCode = await call("2fa/disable", { password: PASSWORD, code: "111111" }, key, session.token);
  assert.equal(noCode.status, 401);
  const off = await call("2fa/disable", { password: PASSWORD, code: recoveryCodes[1] }, key, session.token);
  assert.equal(off.status, 200, await off.clone().text());
  assert.ok((await passwordLogin(admin.email, key)).token, "password only again");
});

test("five wrong codes lock the second step, even for the right code", async () => {
  const admin = await newAdmin("lock");
  const key = `tf-lock-${ts}`;
  const { token, secret } = await enrol(admin, key);
  const step = totpStep(Date.now());
  assert.equal((await call("2fa/enable", { code: totpCode(secret, step) }, key, token)).status, 200);
  const login = await passwordLogin(admin.email, key);
  for (let i = 0; i < 5; i++) {
    const res = await call("login/2fa", { challengeToken: login.challengeToken, code: "000000" }, key);
    assert.ok([401, 429].includes(res.status));
  }
  const locked = await call("login/2fa", { challengeToken: login.challengeToken, code: totpCode(secret, step + 1) }, key);
  assert.equal(locked.status, 429);
  assert.equal(((await locked.json()) as { code: string }).code, "TWO_FACTOR_LOCKED");
});

test("only super admins can enrol, and a forged challenge gets nothing", async () => {
  const visitor = await prisma.user.create({ data: { email: `visitor-2fa-${ts}@example.com`, passwordHash: await bcrypt.hash(PASSWORD, 10), userType: "visitor", termsAcceptedAt: new Date() } });
  userIds.push(visitor.id);
  const { token } = await passwordLogin(visitor.email, `tf-vis-${ts}`);
  assert.equal((await call("2fa/setup", {}, `tf-vis-${ts}`, token)).status, 403);
  assert.equal((await call("login/2fa", { challengeToken: "x".repeat(40), code: "123456" }, `tf-forge-${ts}`)).status, 401);
});
