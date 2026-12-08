import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const emails = [`ea-a-${ts}@example.com`, `ea-b-${ts}@example.com`, `ea-bot-${ts}@example.com`];

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => {
  await prisma.earlyAccessSignup.deleteMany({ where: { email: { in: emails.map((e) => e.toLowerCase()) } } });
  await stop();
});

const post = (body: unknown) => fetch(`${baseUrl}/api/public/early-access`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("early access: stores a signup, lower-cases email, and a repeat updates instead of duplicating", async () => {
  const first = await post({ email: emails[0].toUpperCase(), role: "organizer", name: "A", city: "Pune", consent: true });
  assert.equal(first.status, 202);
  const again = await post({ email: emails[0], role: "exhibitor", consent: true });
  assert.equal(again.status, 202);
  const rows = await prisma.earlyAccessSignup.findMany({ where: { email: emails[0] } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].role, "exhibitor");
  assert.equal(rows[0].name, "A");
});

test("early access: validation rejects bad email, unknown role and missing consent", async () => {
  assert.equal((await post({ email: "nope", role: "organizer", consent: true })).status, 400);
  assert.equal((await post({ email: emails[1], role: "admin", consent: true })).status, 400);
  assert.equal((await post({ email: emails[1], role: "visitor" })).status, 400);
  assert.equal((await post({ email: emails[1], role: "visitor", consent: false })).status, 400);
  assert.equal(await prisma.earlyAccessSignup.count({ where: { email: emails[1] } }), 0);
});

test("early access: honeypot answers the same but stores nothing", async () => {
  const res = await post({ email: emails[2], role: "visitor", consent: true, website: "http://spam.example" });
  assert.equal(res.status, 202);
  assert.equal(await prisma.earlyAccessSignup.count({ where: { email: emails[2] } }), 0);
});

test("early access: admin list requires Super Admin", async () => {
  assert.equal((await fetch(`${baseUrl}/api/platform/early-access`)).status, 401);
});
