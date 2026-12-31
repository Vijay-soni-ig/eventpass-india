import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { WEEKEND_PLAN_CONSENT_TEXT, createWeekendPlanToken, readWeekendPlanToken, runWeeklyEventsTick, weekendPlanDay, weekendPlanEvents } from "../src/lib/weeklyEvents";
import { createNewsletterToken } from "../src/lib/newsletterConsent";
import { renderEmailHtml, renderEmailText } from "../src/lib/emailLayout";
import { startTestServer } from "./helpers/testServer";
import { createHomeFixtures } from "./helpers/homeFixtures";

const ts = Date.now().toString(36);
const city = `Weekpur${ts}`;
const email = `plan-${ts}@example.com`;
let baseUrl: string;
let stop: () => Promise<void>;
let fixtures: Awaited<ReturnType<typeof createHomeFixtures>>;
const before_ = process.env.NOTIFICATION_EMAIL_PROVIDER;

/** The Thursday on or after today in India, 11:00 there. */
const thursday = (() => {
  for (let i = 0; ; i++) {
    const at = new Date(`${new Date(Date.now() + 5.5 * 3_600_000 + i * 86_400_000).toISOString().slice(0, 10)}T05:30:00.000Z`);
    if (at.getUTCDay() === 4) return at;
  }
})();

before(async () => {
  process.env.NOTIFICATION_EMAIL_PROVIDER = "mock";
  ({ baseUrl, stop } = await startTestServer());
  const offset = Math.round((Date.parse(`${weekendPlanDay(thursday)}T00:00:00Z`) - Date.parse(`${new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  fixtures = await createHomeFixtures(ts, city, [
    { title: "Saturday fair", category: "Food & Beverage", from: offset + 2, price: 199 },
    { title: "Next week", category: "Food & Beverage", from: offset + 6 },
  ]);
  await prisma.event.delete({ where: { id: fixtures.expoEvent.id } }).catch(() => undefined);
  await prisma.city.create({ data: { name: city, slug: city.toLowerCase() } });
});
after(async () => {
  if (before_ === undefined) delete process.env.NOTIFICATION_EMAIL_PROVIDER; else process.env.NOTIFICATION_EMAIL_PROVIDER = before_;
  await prisma.weeklyEventsSubscriber.deleteMany({ where: { email: { contains: ts } } });
  await prisma.city.deleteMany({ where: { name: city } });
  await fixtures.cleanup();
  await stop();
});

const post = (url: string, body: unknown) => fetch(`${baseUrl}/api/public/weekend-plan${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const row = () => prisma.weeklyEventsSubscriber.findUnique({ where: { email } });

test("weekend plan: the form and the stored consent say the same", () => {
  const web = fs.readFileSync(path.resolve(__dirname, "../../src/lib/weekendPlan.ts"), "utf8");
  assert.ok(web.includes(JSON.stringify(WEEKEND_PLAN_CONSENT_TEXT)));
});

test("weekend plan: nothing weekly is sent until the address is confirmed, then once a week, until it is stopped", async () => {
  assert.equal((await post("", { email: "nope" })).status, 400);
  assert.equal((await post("", { email: email.toUpperCase(), city: city.toLowerCase() })).status, 202);
  assert.equal((await row())?.city, city);
  assert.equal((await row())?.confirmedAt, null);
  await runWeeklyEventsTick(thursday, 0);
  assert.equal((await row())?.lastSentWeek, null, "not confirmed yet");

  assert.equal((await post("/confirm", { token: "garbage.token.value" })).status, 400);
  assert.equal((await post("/confirm", { token: createWeekendPlanToken(email) })).status, 200);
  assert.ok((await runWeeklyEventsTick(thursday, 0)) >= 1);
  assert.equal((await row())?.lastSentWeek, weekendPlanDay(thursday));
  assert.equal(await runWeeklyEventsTick(thursday, 0), 0, "the same week is never sent twice");

  // Mail apps stop it with one click: the token is in the address.
  assert.equal((await fetch(`${baseUrl}/api/public/weekend-plan/stop?token=${encodeURIComponent(createWeekendPlanToken(email))}`, { method: "POST" })).status, 200);
  assert.ok((await row())?.unsubscribedAt);
  assert.equal(await runWeeklyEventsTick(new Date(thursday.getTime() + 7 * 86_400_000), 0), 0);
});

test("weekend plan: the answer never tells who is on the list, an unknown city is not repeated in an email, and bots store nothing", async () => {
  const other = `other-${ts}@example.com`;
  const first = await post("", { email: other, city: "Win money at evil.example" });
  assert.equal(first.status, 202);
  assert.equal((await prisma.weeklyEventsSubscriber.findUnique({ where: { email: other } }))?.city, null);
  const again = await post("", { email: other });
  assert.deepEqual(await again.json(), await first.json());
  assert.equal((await post("", { email: `bot-${ts}@example.com`, website: "x" })).status, 202);
  assert.equal(await prisma.weeklyEventsSubscriber.count({ where: { email: `bot-${ts}@example.com` } }), 0);
});

test("weekend plan: emails go out on Thursday from ten to eight in India", () => {
  assert.equal(weekendPlanDay(new Date("2027-01-07T04:29:00Z")), null);
  assert.equal(weekendPlanDay(new Date("2027-01-07T04:30:00Z")), "2027-01-07");
  assert.equal(weekendPlanDay(new Date("2027-01-07T14:30:00Z")), null);
  assert.equal(weekendPlanDay(new Date("2027-01-08T06:00:00Z")), null);
});

test("weekend plan: lists this weekend's events in the city with day, place, price and link", async () => {
  const events = await weekendPlanEvents(weekendPlanDay(thursday)!, city);
  assert.deepEqual(events.map((e) => e.title), ["Saturday fair"]);
  assert.equal(events[0].price, "From ₹199");
  assert.ok(events[0].url.endsWith(`/event/${fixtures.events[0].id}`));
  const content = { title: "T", body: "B", events: [{ ...events[0], title: "<b>x</b>" }], supportEmail: "s@example.com", unsubscribeUrl: "https://x.test/stop" };
  assert.ok(renderEmailHtml(content).includes("&lt;b&gt;x&lt;/b&gt;"));
  assert.ok(renderEmailText(content).includes(events[0].url));
});

test("weekend plan: a link names one address and only works for this list", () => {
  assert.equal(readWeekendPlanToken(createWeekendPlanToken("a@example.com")), "a@example.com");
  assert.equal(readWeekendPlanToken(createNewsletterToken("a@example.com")), null);
});
