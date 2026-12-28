import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { test, before, after } from "node:test";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { prisma } from "../src/lib/prisma";
import { setGoogleKeyFetcherForTests } from "../src/lib/googleIdToken";
import { startTestServer } from "./helpers/testServer";

// Sign in with Google: the endpoint must accept only a token Google signed for OUR client id,
// match returning users by Google's account id, and never let a Google login open a platform
// admin account. Google's network call is replaced by a key pair made here; the signature,
// audience, issuer and expiry checks are the real ones.
const ts = Date.now();
const CLIENT_ID = "test-client.apps.googleusercontent.com";
const json = { "Content-Type": "application/json" };
let baseUrl: string;
let stop: () => Promise<void>;
let privateKey: KeyObject;
const emails: string[] = [];
let n = 0;

before(async () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  privateKey = pair.privateKey;
  const jwk = { ...pair.publicKey.export({ format: "jwk" }), kid: "test-key-1", alg: "RS256", use: "sig" };
  setGoogleKeyFetcherForTests(async () => ({ keys: [jwk], maxAgeMs: 60_000 }));
  process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.consentRecord.deleteMany({ where: { user: { email: { in: emails } } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { actorUser: { email: { in: emails } } } }).catch(() => undefined);
    await prisma.authSession.deleteMany({ where: { user: { email: { in: emails } } } }).catch(() => undefined);
    await prisma.exhibitorBusiness.deleteMany({ where: { owner: { email: { in: emails } } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
  } finally {
    setGoogleKeyFetcherForTests(null);
    delete process.env.GOOGLE_CLIENT_ID;
    await stop();
  }
});

const newEmail = (label: string) => {
  const value = `google-${label}-${ts}@example.com`;
  emails.push(value);
  return value;
};

function idToken(claims: Record<string, unknown>, options: { key?: KeyObject; kid?: string; audience?: string; expiresIn?: number } = {}) {
  return jwt.sign(
    { email_verified: true, ...claims },
    options.key ?? privateKey,
    { algorithm: "RS256", keyid: options.kid ?? "test-key-1", issuer: "https://accounts.google.com", audience: options.audience ?? CLIENT_ID, expiresIn: options.expiresIn ?? 600 },
  );
}

const post = (body: Record<string, unknown>) =>
  fetch(`${baseUrl}/api/auth/google`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `g-${ts}-${n++}` }, body: JSON.stringify(body) });

test("the config route gives the client id, or null when Google sign-in is off", async () => {
  const on = await (await fetch(`${baseUrl}/api/auth/google/config`)).json();
  assert.equal(on.clientId, CLIENT_ID);
  delete process.env.GOOGLE_CLIENT_ID;
  const off = await (await fetch(`${baseUrl}/api/auth/google/config`)).json();
  assert.equal(off.clientId, null);
  const refused = await post({ credential: idToken({ sub: "s-off", email: newEmail("off") }) });
  assert.equal(refused.status, 503);
  process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
});

test("a token with no matching account asks for sign-up details instead of creating one", async () => {
  const email = newEmail("noacct");
  const res = await post({ credential: idToken({ sub: `sub-noacct-${ts}`, email, name: "No Acct" }) });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, "GOOGLE_NO_ACCOUNT");
  assert.equal(await prisma.user.findUnique({ where: { email } }), null);

  const noConsent = await post({ credential: idToken({ sub: `sub-noacct-${ts}`, email }), userType: "visitor", acceptedTerms: false });
  assert.equal(noConsent.status, 404);
});

test("sign-up with Google creates a visitor, records consent, and the session works", async () => {
  const email = newEmail("visitor");
  const sub = `sub-visitor-${ts}`;
  const res = await post({ credential: idToken({ sub, email: email.toUpperCase(), name: "Vera Visitor" }), userType: "visitor", acceptedTerms: true });
  assert.equal(res.status, 201, await res.clone().text());
  const body = await res.json();
  assert.equal(body.created, true);
  assert.equal(body.user.email, email);
  assert.equal(body.user.fullName, "Vera Visitor");
  const row = await prisma.user.findUniqueOrThrow({ where: { email } });
  assert.equal(row.googleSubject, sub);
  assert.ok(row.termsAcceptedAt);
  assert.equal(await prisma.consentRecord.count({ where: { userId: row.id, source: "google_signup" } }), 1);

  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${body.token}` } });
  assert.equal(me.status, 200);

  // The same Google account comes back by its id, even if the email on the token changed.
  const again = await post({ credential: idToken({ sub, email: `renamed-${email}`, name: "Vera" }) });
  assert.equal(again.status, 200);
  const againBody = await again.json();
  assert.equal(againBody.created, false);
  assert.equal(againBody.user.id, row.id);
});

test("an existing password account with the same verified email is linked, and keeps its password", async () => {
  const email = newEmail("link");
  const password = "Str0ng!Passw0rd#1";
  // The email was confirmed earlier, so whoever holds the password is the owner.
  const existing = await prisma.user.create({ data: { email, passwordHash: await bcrypt.hash(password, 4), fullName: "Linda Link", userType: "visitor", emailVerifiedAt: new Date() } });
  const sub = `sub-link-${ts}`;
  const res = await post({ credential: idToken({ sub, email }) });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).user.id, existing.id);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: existing.id } })).googleSubject, sub);
  assert.equal(await prisma.auditLog.count({ where: { actorUserId: existing.id, action: "auth.google_link" } }), 1);

  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `g-login-${ts}` }, body: JSON.stringify({ email, password }) });
  assert.equal(login.status, 200);
});

test("a different Google account cannot take over an email already linked to another one", async () => {
  const email = newEmail("taken");
  await prisma.user.create({ data: { email, passwordHash: "x", fullName: "T", userType: "visitor", googleSubject: `sub-owner-${ts}` } });
  const res = await post({ credential: idToken({ sub: `sub-intruder-${ts}`, email }) });
  assert.equal(res.status, 409);
});

test("a platform admin account never signs in with Google", async () => {
  const email = newEmail("admin");
  await prisma.user.create({ data: { email, passwordHash: "x", fullName: "Admin", userType: "visitor", platformRole: "super_admin" } });
  const res = await post({ credential: idToken({ sub: `sub-admin-${ts}`, email }) });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "GOOGLE_PASSWORD_REQUIRED");
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { email } })).googleSubject, null);
});

test("a suspended account is refused", async () => {
  const email = newEmail("suspended");
  await prisma.user.create({ data: { email, passwordHash: "x", fullName: "S", userType: "visitor", suspended: true, googleSubject: `sub-susp-${ts}` } });
  const res = await post({ credential: idToken({ sub: `sub-susp-${ts}`, email }) });
  assert.equal(res.status, 403);
});

test("an exhibitor created with Google gets their business", async () => {
  const email = newEmail("exhibitor");
  const res = await post({ credential: idToken({ sub: `sub-exh-${ts}`, email, name: "Ex Hibitor" }), userType: "exhibitor", companyName: "Acme Stalls", acceptedTerms: true });
  assert.equal(res.status, 201, await res.clone().text());
  const row = await prisma.user.findUniqueOrThrow({ where: { email }, include: { business: true } });
  assert.equal(row.userType, "exhibitor");
  assert.equal(row.business?.companyName, "Acme Stalls");
});

test("tokens Google did not sign for us are refused", async () => {
  const email = newEmail("bad");
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const cases: Array<[string, string]> = [
    ["unverified email", idToken({ sub: "s1", email, email_verified: false })],
    ["wrong audience", idToken({ sub: "s2", email }, { audience: "someone-elses-app.apps.googleusercontent.com" })],
    ["expired", idToken({ sub: "s3", email }, { expiresIn: -60 })],
    ["signed with another key", idToken({ sub: "s4", email }, { key: other })],
    ["unknown key id", idToken({ sub: "s5", email }, { kid: "rotated-away" })],
    ["not a token", "x".repeat(40)],
  ];
  for (const [label, credential] of cases) {
    const res = await post({ credential, userType: "visitor", acceptedTerms: true });
    assert.equal(res.status, 401, label);
  }
  assert.equal(await prisma.user.findUnique({ where: { email } }), null);
});

test("linking an account whose email was never confirmed ends the old password and sessions", async () => {
  // Someone signed up with a stranger's email and a password they know; the real owner then signs in with Google.
  const email = newEmail("preclaim");
  const attackerPassword = "Attack3r!Passw0rd#1";
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `g-pre-${ts}` },
    body: JSON.stringify({ email, password: attackerPassword, fullName: "Pre Claimer", userType: "visitor" }),
  });
  assert.equal(signup.status, 201, await signup.clone().text());
  const attackerToken = (await signup.json()).token as string;
  const before = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${attackerToken}` } });
  assert.equal(before.status, 200);

  const res = await post({ credential: idToken({ sub: `sub-pre-${ts}`, email }) });
  assert.equal(res.status, 200, await res.clone().text());

  const after = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${attackerToken}` } });
  assert.equal(after.status, 401, "the earlier session is ended");
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": `g-pre-login-${ts}` }, body: JSON.stringify({ email, password: attackerPassword }) });
  assert.equal(login.status, 401, "the password set before the email was confirmed no longer works");
});

test("people Google has vouched for do not use up the sign-in limit; tokens that fail do", async () => {
  const key = `g-limit-${ts}`;
  const send = (credential: string) =>
    fetch(`${baseUrl}/api/auth/google`, { method: "POST", headers: { ...json, "X-Test-Rate-Limit-Key": key }, body: JSON.stringify({ credential }) }).then((r) => r.status);
  const newcomer = idToken({ sub: `sub-limit-${ts}`, email: newEmail("limit") });
  for (let i = 0; i < 22; i += 1) assert.equal(await send(newcomer), 404, `newcomer ${i + 1}`);
  const forged = idToken({ sub: `sub-limit-${ts}`, email: newEmail("limit") }, { audience: "someone-else" });
  for (let i = 0; i < 20; i += 1) assert.equal(await send(forged), 401, `forged ${i + 1}`);
  assert.equal(await send(newcomer), 429);
});

test("an account made at a ticket counter opens with Google only after the terms are accepted", async () => {
  const email = newEmail("counterguest");
  const guest = await prisma.user.create({ data: { email, passwordHash: "x", fullName: "Counter Guest", userType: "visitor", guestSince: new Date() } });
  const credential = () => idToken({ sub: `sub-counterguest-${ts}`, email });
  const first = await post({ credential: credential() });
  assert.equal(first.status, 404);
  assert.equal((await first.json()).code, "GOOGLE_NO_ACCOUNT");
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: guest.id } })).googleSubject, null);
  const business = await post({ credential: credential(), userType: "organizer", acceptedTerms: true });
  assert.equal(business.status, 409, "it holds a visitor's tickets, so it doesn't silently open as something else");
  const opened = await post({ credential: credential(), userType: "visitor", acceptedTerms: true });
  assert.equal(opened.status, 200, await opened.clone().text());
  const row = await prisma.user.findUniqueOrThrow({ where: { id: guest.id } });
  assert.ok(row.termsAcceptedAt && row.emailVerifiedAt && row.googleSubject);
  assert.equal(row.guestSince, null);
  assert.equal(await prisma.consentRecord.count({ where: { userId: guest.id, source: "guest_account_opened" } }), 1);
  assert.equal((await post({ credential: credential() })).status, 200, "asked only once");
});
