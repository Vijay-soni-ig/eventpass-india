import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "./helpers/testServer";
import { prisma } from "../src/lib/prisma";
import { hashEmailCode } from "../src/lib/emailLoginCode";

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

const PASSWORD = "TestPassword123!";
const post = (path: string, key: string, body: unknown) =>
  fetch(`${baseUrl}/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": key },
    body: JSON.stringify(body),
  });
const signUp = (key: string, email: string) =>
  post("signup", key, { email, password: PASSWORD, fullName: "Venue Visitor", userType: "visitor", acceptedTerms: true });

const wrong = (key: string, email: string) => post("login", key, { email, password: "WrongPassword123!" }).then((r) => r.status);

test("twenty wrong passwords block one account for that address, and leave the others at the venue alone", async () => {
  const key = `a1-auth-${Date.now()}`;
  const staff = `staff-${key}@example.com`;
  assert.equal((await signUp(key, staff)).status, 201);
  const victim = `missing-${key}@example.com`;
  for (let attempt = 0; attempt < 20; attempt += 1) assert.equal(await wrong(key, attempt % 2 ? victim : victim.toUpperCase()), 401);
  assert.equal(await wrong(key, victim), 429);
  assert.equal((await post("login", key, { email: staff, password: PASSWORD })).status, 200);
});

test("trying many accounts from one address stops at a hundred", async () => {
  const key = `a1-spray-${Date.now()}`;
  const statuses: number[] = [];
  for (let round = 0; round < 6; round += 1) statuses.push(...await Promise.all(Array.from({ length: 20 }, (_, i) => wrong(key, `nobody-${round}-${i}-${key}@example.com`))));
  assert.equal(statuses.filter((status) => status === 401).length, 100);
  assert.equal(statuses.filter((status) => status === 429).length, 20);
});

test("spelling the address of the page differently gives no new tries", async () => {
  const key = `a1-case-${Date.now()}`;
  const email = `nobody-${key}@example.com`;
  const statuses: number[] = [];
  for (let i = 0; i < 21; i += 1) statuses.push((await post(["login", "Login", "LOGIN/"][i % 3], key, { email, password: PASSWORD })).status);
  assert.equal(statuses.indexOf(429), 20);
});

test("a whole venue can confirm its email addresses", async () => {
  const key = `a1-confirm-${Date.now()}`;
  for (let i = 0; i < 25; i += 1) {
    const email = `${i}-${key}@example.com`;
    const { token } = await (await signUp(`${key}-${i}`, email)).json() as { token: string };
    const signedIn = (path: string, body: unknown) => fetch(`${baseUrl}/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": key }, body: JSON.stringify(body) });
    assert.equal((await signedIn("verify-email/send", {})).status, 202, `person ${i + 1}`);
    await prisma.emailLoginCode.updateMany({ where: { email }, data: { codeHash: hashEmailCode(email, "123456") } });
    assert.equal((await signedIn("verify-email", { code: "123456" })).status, 200, `person ${i + 1}`);
  }
});

test("a second factor is guessed twenty times at most, whatever email the request carries", async () => {
  const key = `a1-2fa-${Date.now()}`;
  const statuses: number[] = [];
  for (let i = 0; i < 21; i += 1) statuses.push((await post("login/2fa", key, { challengeToken: "x", code: "000000", email: `${i}@example.com` })).status);
  assert.equal(statuses.indexOf(429), 20);
});

test("correct sign-ins from one address do not use up the limit, and do not wipe out failed ones", async () => {
  const key = `a1-venue-${Date.now()}`;
  const email = `${key}@example.com`;
  assert.equal((await signUp(key, email)).status, 201);

  for (let i = 0; i < 19; i += 1) assert.equal((await post("login", key, { email, password: "WrongPassword123!" })).status, 401);
  for (let i = 0; i < 25; i += 1) assert.equal((await post("login", key, { email, password: PASSWORD })).status, 200, `sign-in ${i + 1}`);

  // The 19 wrong ones still stand: one more is answered, the next is refused, and then even the right password waits.
  assert.equal((await post("login", key, { email, password: "WrongPassword123!" })).status, 401);
  assert.equal((await post("login", key, { email, password: "WrongPassword123!" })).status, 429);
  const refused = await post("login", key, { email, password: PASSWORD });
  assert.equal(refused.status, 429);
  assert.deepEqual(await refused.json(), { error: "Too many attempts. Please try again later." });
});

test("wrong passwords sent all at once cannot slip past the limit", async () => {
  const key = `a1-burst-${Date.now()}`;
  const statuses = await Promise.all(
    Array.from({ length: 40 }, (_, i) => post("login", key, { email: `nobody-${key}@example.com`, password: PASSWORD }).then((r) => r.status)),
  );
  assert.equal(statuses.filter((status) => status === 401).length, 20);
  assert.equal(statuses.filter((status) => status === 429).length, 20);
});

test("sign-ups and emails have their own limit, which counts every request and leaves sign-in alone", async () => {
  const key = `a1-signup-${Date.now()}`;
  const email = `${key}@example.com`;
  assert.equal((await signUp(key, email)).status, 201);
  for (let i = 0; i < 19; i += 1) assert.equal((await post("forgot-password", key, { email: `nobody-${i}-${key}@example.com` })).status, 200);
  assert.equal((await post("forgot-password", key, { email: `nobody-${key}@example.com` })).status, 429);
  assert.equal((await signUp(key, `second-${email}`)).status, 429);
  assert.equal((await post("login", key, { email, password: PASSWORD })).status, 200);
});
