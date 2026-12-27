import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

test("login rate limit blocks repeated authentication attempts", async () => {
  const key = `a1-auth-${Date.now()}`;
  const responses: Response[] = [];

  for (let attempt = 0; attempt < 20; attempt += 1) {
    responses.push(
      await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Test-Rate-Limit-Key": key,
        },
        body: JSON.stringify({
          email: `missing-${attempt}-${key}@example.com`,
          password: "WrongPassword123!",
        }),
      }),
    );
  }

  assert.ok(responses.every((response) => response.status === 401));

  const blocked = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Test-Rate-Limit-Key": key,
    },
    body: JSON.stringify({
      email: `blocked-${key}@example.com`,
      password: "WrongPassword123!",
    }),
  });

  assert.equal(blocked.status, 429);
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
    Array.from({ length: 40 }, (_, i) => post("login", key, { email: `nobody-${i}-${key}@example.com`, password: PASSWORD }).then((r) => r.status)),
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
