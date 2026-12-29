import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { isoDay, todayInIndia } from "../src/lib/expoCalendar";
import { CHECKED_ON, STARTER_EXPOS } from "../src/lib/expoStarterList";
import { startTestServer } from "./helpers/testServer";

// Answers are read loosely on purpose: the assertions say what must be in them.
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const users: string[] = [];
const name = `Calendar Expo ${ts}`;
let admin = "", visitor = "", organizerId = "";
const plus = (days: number) => isoDay(new Date(todayInIndia().getTime() + days * 86_400_000));

async function signup(label: string, superAdmin: boolean) {
  const r = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `expo-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Expo ${label}`, userType: "visitor" }) }).then((x) => x.json());
  users.push(r.user.id);
  if (superAdmin) await prisma.user.update({ where: { id: r.user.id }, data: { platformRole: "super_admin" } });
  return r.token as string;
}
const call = async (method: string, path: string, body?: unknown, token = "") => {
  const r = await fetch(baseUrl + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json().catch(() => null)) as Json };
};
const expo = (extra: object = {}) => ({ name, startDate: plus(10), endDate: plus(12), city: "Surat", venue: "Hall A", officialUrl: "https://example.org/expo", sourceUrl: "https://example.org/dates", ...extra });
const onCalendar = async () => (await call("GET", "/api/public/expo-calendar")).body.entries.filter((e: Json) => e.name.startsWith(name));

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  admin = await signup("admin", true);
  visitor = await signup("visitor", false);
  organizerId = (await prisma.organizer.create({ data: { name: `Expo Org ${ts}` } })).id;
});
after(async () => {
  const mine = await prisma.expoListing.findMany({ where: { OR: [{ name: { startsWith: name } }, { name: { in: STARTER_EXPOS.map((s) => s.name) } }] }, select: { id: true } });
  await prisma.supportTicket.deleteMany({ where: { source: { in: mine.map((m) => `expo-claim:${m.id}`) } } });
  await prisma.expoListing.deleteMany({ where: { id: { in: mine.map((m) => m.id) } } });
  await prisma.event.deleteMany({ where: { organizerId } });
  if (organizerId) await prisma.organizer.delete({ where: { id: organizerId } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await stop();
});

let id = "", slug = "";

test("only an admin can add an expo, and it starts as a draft nobody else sees", async () => {
  assert.equal((await call("POST", "/api/platform/expo-calendar", expo())).status, 401);
  assert.equal((await call("POST", "/api/platform/expo-calendar", expo(), visitor)).status, 403);
  const made = await call("POST", "/api/platform/expo-calendar", expo(), admin);
  assert.equal(made.status, 201);
  ({ id, slug } = made.body.listing);
  assert.equal(made.body.listing.status, "DRAFT");
  assert.equal(made.body.listing.checkedAt, plus(0));
  assert.match(slug, /surat-\d{4}$/);
  assert.equal((await onCalendar()).length, 0);
  assert.equal((await call("GET", `/api/public/expo-calendar/${slug}`)).status, 404);
  assert.equal((await call("POST", `/api/public/expo-calendar/${slug}/claim`, { name: "Asha", email: "a@example.com", phone: "9876543210", role: "Owner" })).status, 404);
});

test("wrong dates, unsafe links and doubles are refused", async () => {
  const bad = async (extra: object) => (await call("POST", "/api/platform/expo-calendar", expo(extra), admin)).status;
  assert.equal(await bad({ name: `${name} B`, endDate: plus(9) }), 400);
  assert.equal(await bad({ name: `${name} B`, endDate: plus(200) }), 400);
  assert.equal(await bad({ name: `${name} B`, startDate: "2027-02-30" }), 400);
  assert.equal(await bad({ name: `${name} B`, officialUrl: "javascript:alert(1)" }), 400);
  assert.equal(await bad({ name: `${name} B`, categoryId: "11111111-1111-4111-8111-111111111111" }), 400);
  assert.equal(await bad({ name: name.toUpperCase() }), 409);
});

test("a published expo is on the calendar with its own site and the day it was checked", async () => {
  assert.equal((await call("PATCH", `/api/platform/expo-calendar/${id}`, { status: "PUBLISHED" }, visitor)).status, 403);
  assert.equal((await call("PATCH", `/api/platform/expo-calendar/${id}`, { status: "PUBLISHED" }, admin)).status, 200);
  const [entry] = await onCalendar();
  assert.equal(entry.kind, "listing");
  assert.equal(entry.path, `/expo-calendar/${slug}`);
  const page = (await call("GET", `/api/public/expo-calendar/${slug}`)).body.listing;
  assert.equal(page.officialUrl, "https://example.org/expo");
  assert.equal(page.checkedAt, plus(0));
  assert.equal(page.ended, false);
  assert.equal(page.sourceUrl, "https://example.org/dates");
});

test("an expo stays through its last day and leaves the calendar after it", async () => {
  await prisma.expoListing.update({ where: { id }, data: { startDate: new Date(plus(-2)), endDate: new Date(plus(0)) } });
  assert.equal((await onCalendar()).length, 1);
  await prisma.expoListing.update({ where: { id }, data: { endDate: new Date(plus(-1)) } });
  assert.equal((await onCalendar()).length, 0);
  assert.equal((await call("GET", `/api/public/expo-calendar/${slug}`)).body.listing.ended, true);
  const ended = await call("GET", `/api/platform/expo-calendar?view=ended&search=${encodeURIComponent(name)}`, undefined, admin);
  assert.equal(ended.body.total, 1);
  await prisma.expoListing.update({ where: { id }, data: { startDate: new Date(plus(10)), endDate: new Date(plus(12)) } });
});

test("dates nobody looked at for 45 days are due, and one tap clears it", async () => {
  await prisma.expoListing.update({ where: { id }, data: { checkedAt: new Date(plus(-46)) } });
  const due = () => call("GET", `/api/platform/expo-calendar?view=due&search=${encodeURIComponent(name)}`, undefined, admin).then((r) => r.body.total);
  assert.equal(await due(), 1);
  assert.equal((await call("PATCH", `/api/platform/expo-calendar/${id}`, { checkedToday: true }, admin)).body.listing.checkedAt, plus(0));
  assert.equal(await due(), 0);
});

test("a claim reaches the support queue once per person", async () => {
  const claim = (extra: object = {}) => call("POST", `/api/public/expo-calendar/${slug}/claim`, { name: "Asha Patel", email: `Claim-${ts}@example.com`, phone: "+91 98765 43210", role: "Director", ...extra });
  assert.equal((await claim({ phone: "abc" })).status, 400);
  assert.equal((await claim({ website: "http://spam" })).status, 202);
  assert.equal((await claim()).status, 202);
  assert.equal((await claim()).status, 202);
  const tickets = await prisma.supportTicket.findMany({ where: { source: `expo-claim:${id}` }, include: { messages: true } });
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].kind, "expo_claim");
  assert.match(tickets[0].messages[0].body, /Director/);
  const queue = await call("GET", "/api/platform/support?kind=expo_claim", undefined, admin);
  assert.equal(queue.status, 200);
});

test("once the organizer runs it here, the calendar shows the event instead", async () => {
  const event = await prisma.event.create({ data: { title: `${name} here`, eventType: "EXHIBITION", status: "DRAFT", visibility: "public", organizerId, ownerId: users[1], startDate: new Date(plus(10)), endDate: new Date(plus(12)), city: "Surat" } });
  assert.equal((await call("PATCH", `/api/platform/expo-calendar/${id}`, { eventId: event.id }, admin)).status, 200);
  assert.deepEqual((await onCalendar()).map((e: Json) => e.kind), ["listing"], "a draft event does not replace the listing yet");
  await prisma.event.update({ where: { id: event.id }, data: { status: "PUBLISHED" } });
  const now = await onCalendar();
  assert.deepEqual(now.map((e: Json) => [e.kind, e.path]), [["event", `/event/${event.id}`]]);
  assert.equal((await call("GET", `/api/public/expo-calendar/${slug}`)).body.movedTo, `/event/${event.id}`);
  const second = await call("POST", "/api/platform/expo-calendar", expo({ name: `${name} C` }), admin);
  assert.equal((await call("PATCH", `/api/platform/expo-calendar/${second.body.listing.id}`, { eventId: event.id }, admin)).status, 409);
});

test("the starter list is added once, as drafts", async () => {
  assert.equal((await call("POST", "/api/platform/expo-calendar/starter-list", {}, visitor)).status, 403);
  const ahead = STARTER_EXPOS.filter((s) => s.endDate >= plus(0)).length;
  const first = await call("POST", "/api/platform/expo-calendar/starter-list", {}, admin);
  assert.equal(first.body.added, ahead);
  assert.equal((await call("POST", "/api/platform/expo-calendar/starter-list", {}, admin)).body.added, 0);
  const rows = await prisma.expoListing.findMany({ where: { name: { in: STARTER_EXPOS.map((s) => s.name) } } });
  assert.ok(rows.every((r) => r.status === "DRAFT" && isoDay(r.checkedAt) === CHECKED_ON));
  assert.equal(new Set(rows.map((r) => r.slug)).size, rows.length);
});

test("the starter list has sane dates and safe links", () => {
  for (const s of STARTER_EXPOS) {
    assert.ok(s.endDate >= s.startDate, s.name);
    assert.ok(Date.parse(s.endDate) - Date.parse(s.startDate) <= 6 * 86_400_000, s.name);
    assert.match(s.url, /^https:\/\//);
  }
});
