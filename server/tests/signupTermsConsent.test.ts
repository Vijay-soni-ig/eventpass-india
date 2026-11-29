import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const emails: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  await stop();
  await prisma.$disconnect();
});

// The harness fills acceptedTerms for fixtures; "X-Test-Keep-Terms-Unset" opts out so these
// tests hit the server exactly as a hand-written API client would.
const signup = (label: string, extra: Record<string, unknown>, keepUnset = false) => {
  const email = `terms-${label}-${ts}@example.com`;
  emails.push(email);
  return fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(keepUnset ? { "X-Test-Keep-Terms-Unset": "1" } : {}) },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: "Terms Tester", userType: "visitor", ...extra }),
  }).then(async (res) => ({ res, email }));
};

test("signup without acceptedTerms is refused and creates no account", async () => {
  const { res, email } = await signup("missing", {}, true);
  assert.equal(res.status, 400);
  assert.match(((await res.json()) as { error: string }).error, /Terms of Service/);
  assert.equal(await prisma.user.count({ where: { email } }), 0);
});

test("acceptedTerms=false (or a non-boolean) is refused for every account type", async () => {
  for (const [label, userType] of [["v", "visitor"], ["e", "exhibitor"], ["o", "organizer"]] as const) {
    const { res, email } = await signup(`false-${label}`, { acceptedTerms: false, userType }, true);
    assert.equal(res.status, 400, `${userType} with acceptedTerms=false`);
    assert.equal(await prisma.user.count({ where: { email } }), 0);
  }
  const { res } = await signup("string", { acceptedTerms: "yes" }, true);
  assert.equal(res.status, 400, "a truthy string is not consent");
});

test("signup with acceptedTerms=true succeeds and records when consent was given", async () => {
  const before = Date.now();
  const { res, email } = await signup("ok", { acceptedTerms: true }, true);
  assert.equal(res.status, 201, await res.clone().text());
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  assert.ok(user.termsAcceptedAt, "consent timestamp must be stored");
  assert.ok(user.termsAcceptedAt.getTime() >= before - 1000);
});
