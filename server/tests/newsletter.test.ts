import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { NEWSLETTER_CONSENT_TEXT, createNewsletterToken, readNewsletterToken } from "../src/lib/newsletterConsent";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const emails = [`nl-a-${ts}@example.com`, `nl-b-${ts}@example.com`, `nl-bot-${ts}@example.com`];

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => {
  await prisma.newsletterSubscriber.deleteMany({ where: { email: { in: emails } } });
  await stop();
});

const post = (url: string, body: unknown) => fetch(`${baseUrl}${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("newsletter: stores the address in lower case with the consent wording; a repeat does not duplicate", async () => {
  assert.equal((await post("/api/public/newsletter", { email: emails[0].toUpperCase(), source: "guides", consent: true })).status, 202);
  assert.equal((await post("/api/public/newsletter", { email: emails[0], source: "guides", consent: true })).status, 202);
  const rows = await prisma.newsletterSubscriber.findMany({ where: { email: emails[0] } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].consentText, NEWSLETTER_CONSENT_TEXT);
  assert.equal(rows[0].unsubscribedAt, null);
});

test("newsletter: needs a valid email and a ticked consent box", async () => {
  // The sign-up route allows 8 posts an hour per IP, so this test file keeps to 7.
  assert.equal((await post("/api/public/newsletter", { email: "nope", consent: true })).status, 400);
  assert.equal((await post("/api/public/newsletter", { email: emails[1], consent: false })).status, 400);
  assert.equal((await post("/api/public/newsletter", { email: emails[1], consent: true, source: "elsewhere" })).status, 400);
  assert.equal(await prisma.newsletterSubscriber.count({ where: { email: emails[1] } }), 0);
});

test("newsletter: the honeypot answers the same but stores nothing", async () => {
  const res = await post("/api/public/newsletter", { email: emails[2], consent: true, website: "http://spam.example" });
  assert.equal(res.status, 202);
  assert.equal(await prisma.newsletterSubscriber.count({ where: { email: emails[2] } }), 0);
});

test("newsletter: unsubscribing needs a valid signed token, keeps the row, and only a new ticked consent re-subscribes", async () => {
  assert.equal((await post("/api/public/newsletter/unsubscribe", { token: "garbage.token.value" })).status, 400);
  const other = createNewsletterToken(emails[0]).replace(/.$/, (c) => (c === "A" ? "B" : "A"));
  assert.equal((await post("/api/public/newsletter/unsubscribe", { token: other })).status, 400);
  assert.equal((await prisma.newsletterSubscriber.findUnique({ where: { email: emails[0] } }))?.unsubscribedAt, null);

  assert.equal((await post("/api/public/newsletter/unsubscribe", { token: createNewsletterToken(emails[0]) })).status, 200);
  const left = await prisma.newsletterSubscriber.findUnique({ where: { email: emails[0] } });
  assert.ok(left?.unsubscribedAt);
  // A second click and an unknown address both answer the same and change nothing else.
  assert.equal((await post("/api/public/newsletter/unsubscribe", { token: createNewsletterToken(emails[0]) })).status, 200);
  assert.equal((await post("/api/public/newsletter/unsubscribe", { token: createNewsletterToken(`unknown-${ts}@example.com`) })).status, 200);
  assert.equal((await post("/api/public/newsletter", { email: emails[0], consent: true })).status, 202);
  assert.equal((await prisma.newsletterSubscriber.findUnique({ where: { email: emails[0] } }))?.unsubscribedAt, null);
});

test("newsletter: tokens name one address and cannot be forged", () => {
  const token = createNewsletterToken("a@example.com");
  assert.equal(readNewsletterToken(token), "a@example.com");
  const [payload] = token.split(".");
  const forged = `${Buffer.from(JSON.stringify({ e: "b@example.com" })).toString("base64url")}.${token.split(".")[1]}`;
  assert.equal(readNewsletterToken(forged), null);
  assert.equal(readNewsletterToken(payload), null);
});

test("newsletter: the admin list needs a Super Admin", async () => {
  assert.equal((await fetch(`${baseUrl}/api/platform/newsletter`)).status, 401);
});

test("newsletter: the consent wording stored by the server is the sentence the form shows", () => {
  const web = fs.readFileSync(path.resolve(__dirname, "../../src/lib/newsletterConsent.ts"), "utf8");
  assert.ok(web.includes(JSON.stringify(NEWSLETTER_CONSENT_TEXT)), "src/lib/newsletterConsent.ts must hold the same sentence");
});
