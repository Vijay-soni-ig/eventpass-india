import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { periodAsked, runAsk, timeline, type AskAnswer, type AskChoice } from "../src/lib/ai/askEvent";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** Ask your event: every number equals the report page's own number, and nobody reads another organizer's events. */

const ts = Date.now();
let baseUrl = "";
let stop: () => Promise<void>;
let owner: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let rival: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let service: http.Server;
let requests: string[] = [];
let answer: unknown;
const env = { key: process.env.ANTHROPIC_API_KEY, url: process.env.ANTHROPIC_BASE_URL };
let pricingVersionId = "";
const payments: string[] = [];
let limitBefore: number | null = null;
const ids = { expo: "", expoEvent: "", talk: "", rivalTalk: "" };
const NOV = (day: number, hour = 6) => new Date(Date.UTC(2026, 10, day, hour));

const choose = (over: Partial<AskChoice>): AskChoice => ({ report: "tickets", show: null, by: null, moneyFrom: "all", eventWords: [], eventWhen: "any", dateFrom: null, dateTo: null, ...over });
const limit = (rupees: number | null) => prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { aiMonthlyLimitInr: rupees }, create: { id: "singleton", aiMonthlyLimitInr: rupees } });

async function call<T>(token: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(baseUrl + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `ask-${Math.random()}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json()) as T };
}
/** What the endpoint does once the AI has chosen. */
async function ask(token: string, over: Partial<AskChoice>) {
  const userId = token === owner.token ? owner.userId : rival.userId;
  return JSON.parse(JSON.stringify(await runAsk(await prisma.user.findUniqueOrThrow({ where: { id: userId } }), choose(over), null))) as AskAnswer;
}
async function askAloud(token: string, over: Partial<AskChoice>) {
  answer = choose(over);
  const res = await call<AskAnswer>(token, "/api/organizer/ai/ask", { question: "How is it going?" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}
async function number(token: string, over: Partial<AskChoice>) {
  const got = await ask(token, over);
  assert.equal(got.kind, "answer", JSON.stringify(got));
  return got as Extract<AskAnswer, { kind: "answer" }>;
}
const valueOf = (got: Extract<AskAnswer, { kind: "answer" }>, label: string) => [got.main, ...got.others].find((n) => n.label === label)?.value;

/** One order with its tickets, as the checkout leaves it. */
async function order(eventId: string, typeId: string, userId: string, o: { at: Date; quantity: number; amount: number; refunded?: number; source?: string; used?: number; cancelled?: number }) {
  const n = Math.random().toString(36).slice(2);
  const payment = await prisma.payment.create({ data: { pricingVersionId, organizerAmount: o.amount, amount: o.amount, baseAmount: o.amount, status: o.refunded ? "partially_refunded" : "paid", refundedAmount: o.refunded ?? 0, provider: "mock", providerPaymentId: `pay_${n}`, createdAt: o.at } });
  payments.push(payment.id);
  const row = await prisma.eventTicketOrder.create({
    data: { eventId, userId, status: "PAID", quantity: o.quantity, subtotal: o.amount, totalAmount: o.amount, paymentId: payment.id, source: o.source, createdAt: o.at, idempotencyKey: n },
  });
  for (let i = 0; i < o.quantity; i++) {
    const status = i < (o.used ?? 0) ? "USED" : i < (o.used ?? 0) + (o.cancelled ?? 0) ? "REFUNDED" : "ACTIVE";
    await prisma.eventTicket.create({ data: { eventId, eventTicketOrderId: row.id, eventTicketTypeId: typeId, userId, ticketCode: `T-${n}-${i}`, qrTokenHash: `q-${n}-${i}`, status, issuedAt: o.at, checkedInAt: status === "USED" ? NOV(20) : null, attendeeName: "Guest", attendeeEmail: "guest@example.com" } });
  }
}

before(async () => {
  service = http.createServer((req, res) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      requests.push(data);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", stop_sequence: null, content: [{ type: "text", text: JSON.stringify(answer) }], usage: { input_tokens: 900, output_tokens: 100 } }));
    });
  });
  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = "test-key";
  limitBefore = (await prisma.platformSettings.findUnique({ where: { id: "singleton" } }))?.aiMonthlyLimitInr ?? null;
  await limit(100_000);
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `ask-owner-${ts}`, ts);
  rival = await bootstrapOrganizer(baseUrl, `ask-rival-${ts}`, ts);

  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ select: { id: true } })).id;
  // The helper's own exhibition would be in every total.
  for (const o of [owner, rival]) await prisma.event.deleteMany({ where: { organizerId: o.organizerId } }).then(() => prisma.exhibition.deleteMany({ where: { organizerId: o.organizerId } }));

  const mine = { organizerId: owner.organizerId, ownerId: owner.userId };
  const expoEvent = await prisma.event.create({ data: { ...mine, title: "Surat Textile Expo", city: "Surat", eventType: "EXHIBITION", status: "PUBLISHED", startDate: NOV(20, 0), endDate: NOV(22, 0), moduleEnablements: { create: [{ moduleType: "ANALYTICS", enabled: true }] } } });
  const expo = await prisma.exhibition.create({
    data: { ...mine, eventId: expoEvent.id, name: "Surat Textile Expo", status: "live", startDate: NOV(20, 0), endDate: NOV(22, 0), stalls: { create: [{ code: "A1", status: "sold" }, { code: "A2", status: "sold" }, { code: "A3" }, { code: "A4" }, { code: "A5", status: "reserved", reservedAt: new Date() }] } },
  });
  const talk = await prisma.event.create({ data: { ...mine, title: "Founders Talk", city: "Surat", eventType: "CONFERENCE", status: "PUBLISHED", startDate: new Date(Date.now() + 40 * 86_400_000), moduleEnablements: { create: [{ moduleType: "ANALYTICS", enabled: true }] } } });
  const rivalTalk = await prisma.event.create({ data: { organizerId: rival.organizerId, ownerId: rival.userId, title: "Rival Summit", city: "Pune", eventType: "CONFERENCE", status: "PUBLISHED", moduleEnablements: { create: [{ moduleType: "ANALYTICS", enabled: true }] } } });
  Object.assign(ids, { expo: expo.id, expoEvent: expoEvent.id, talk: talk.id, rivalTalk: rivalTalk.id });
  const type = (eventId: string, name: string) => prisma.eventTicketType.create({ data: { eventId, name, price: 100, capacity: 500 } });
  const [entry, vip, seat, rivalSeat] = [await type(expoEvent.id, "Entry"), await type(expoEvent.id, "VIP"), await type(talk.id, "Seat"), await type(rivalTalk.id, "Seat")];
  await order(expoEvent.id, entry.id, owner.userId, { at: NOV(2), quantity: 3, amount: 300, source: "instagram", used: 2 });
  // 19:00 UTC on the 4th is already the 5th in India.
  await order(expoEvent.id, vip.id, owner.userId, { at: NOV(4, 19), quantity: 2, amount: 1000, refunded: 500, cancelled: 1 });
  await order(talk.id, seat.id, owner.userId, { at: NOV(9), quantity: 4, amount: 800, source: "whatsapp" });
  await order(rivalTalk.id, rivalSeat.id, rival.userId, { at: NOV(3), quantity: 9, amount: 9000, source: "secret" });
  const stall = await prisma.stall.findFirstOrThrow({ where: { exhibitionId: expo.id, code: "A1" } });
  const paid = await prisma.payment.create({ data: { pricingVersionId, organizerAmount: 25000, amount: 25000, baseAmount: 25000, status: "paid", provider: "mock", createdAt: NOV(6) } });
  payments.push(paid.id);
  await prisma.stallBooking.create({ data: { exhibitionId: expo.id, stallId: stall.id, amountPaid: 25000, paymentStatus: "paid", paymentId: paid.id, createdAt: NOV(6) } });
  for (const [i, status] of (["NEW", "CONVERTED", "NEW"] as const).entries()) {
    await prisma.eventLead.create({ data: { eventId: i < 2 ? expoEvent.id : talk.id, visitorName: `Lead ${i}`, status, capturedAt: NOV(20 + i) } });
  }
  for (const status of ["CONFIRMED", "CONFIRMED", "PENDING"] as const) {
    await prisma.eventRegistration.create({ data: { eventId: talk.id, fullName: "R", email: `r${Math.random()}@example.com`, status } });
  }
});

after(async () => {
  process.env.ANTHROPIC_API_KEY = env.key;
  process.env.ANTHROPIC_BASE_URL = env.url;
  if (env.key === undefined) delete process.env.ANTHROPIC_API_KEY;
  if (env.url === undefined) delete process.env.ANTHROPIC_BASE_URL;
  await limit(limitBefore);
  await prisma.aiUsage.deleteMany({ where: { userId: { in: [owner.userId, rival.userId] } } });
  const events = { eventId: { in: [ids.expoEvent, ids.talk, ids.rivalTalk] } };
  await prisma.eventLead.deleteMany({ where: events });
  await prisma.eventRegistration.deleteMany({ where: events });
  await prisma.eventTicket.deleteMany({ where: events });
  await prisma.eventTicketOrder.deleteMany({ where: events });
  await prisma.stallBooking.deleteMany({ where: { exhibitionId: ids.expo } });
  await prisma.payment.deleteMany({ where: { id: { in: payments } } });
  await prisma.eventTicketType.deleteMany({ where: events });
  await prisma.exhibition.deleteMany({ where: { id: ids.expo } });
  await prisma.event.deleteMany({ where: { id: { in: [ids.expoEvent, ids.talk, ids.rivalTalk] } } });
  await cleanupOrganizers([owner.organizerId, rival.organizerId]);
  await stop();
  await new Promise((resolve) => service.close(resolve));
});

test("tickets, arrivals and money equal the page the answer links to, for all events, one event and some days", async () => {
  type Visitors = { counts: { checked_in: number; not_checked_in: number; cancelled: number } };
  type Payments = { totals: { received: number; refunded: number; net: number } };
  const same = async (path: string, api: string, got: Extract<AskAnswer, { kind: "answer" }>) => {
    assert.ok(got.report.path.startsWith(path), got.report.path);
    return api + got.report.path.slice(path.length);
  };
  for (const over of [{}, { eventWords: ["textile"] }, { dateFrom: "2026-11-02", dateTo: "2026-11-05" }, { eventWords: ["founders"], dateFrom: "2026-11-01", dateTo: "2026-11-30" }]) {
    const tickets = await number(owner.token, { report: "tickets", ...over });
    const visitors = (await call<Visitors>(owner.token, await same("/organizer/visitors", "/api/bookings/visitors", tickets))).body.counts;
    assert.equal(tickets.main.value, visitors.checked_in + visitors.not_checked_in);
    assert.equal(valueOf(tickets, "cancelled or refunded"), visitors.cancelled);
    assert.equal(tickets.chart?.rows.reduce((sum, row) => sum + row.value, 0) ?? tickets.main.value, tickets.main.value, "the bars add up to the number");

    const arrived = await number(owner.token, { report: "checkins", ...over });
    const came = (await call<Visitors>(owner.token, await same("/organizer/visitors", "/api/bookings/visitors", arrived))).body.counts;
    assert.equal(arrived.main.value, came.checked_in);

    for (const moneyFrom of ["all", "tickets", "stalls"] as const) {
      const got = await number(owner.token, { report: "money", moneyFrom, show: "net", ...over });
      const { totals } = (await call<Payments>(owner.token, await same("/organizer/payments", "/api/organizer/payments/overview", got))).body;
      assert.deepEqual([got.main.value, ...got.others.map((n) => n.value)], [totals.net, totals.received, totals.refunded]);
    }
  }
  assert.equal((await number(owner.token, { report: "tickets" })).main.value, 8);
  assert.equal((await number(owner.token, { report: "money", show: "received" })).main.value, 27_100);
  assert.equal((await number(owner.token, { report: "money", dateFrom: "2026-11-05", dateTo: "2026-11-05" })).main.value, 1000, "days are India days");
  assert.equal((await number(owner.token, { report: "tickets", dateFrom: "2026-11-04", dateTo: "2026-11-04" })).main.value, 0);
});

test("stalls, exhibitors, leads, registrations and links equal their pages", async () => {
  const stalls = await number(owner.token, { report: "stalls", show: "free" });
  assert.deepEqual([stalls.main.value, valueOf(stalls, "stalls sold"), valueOf(stalls, "reserved"), valueOf(stalls, "of stalls sold")], [2, 2, 1, 40]);

  const leads = await number(owner.token, { report: "leads", eventWords: ["textile"], dateFrom: "2026-11-20", dateTo: "2026-11-20" });
  const page = (await call<{ totalLeads: number }>(owner.token, "/api/organizer/leads/analytics" + leads.report.path.slice("/organizer/leads/analytics".length))).body;
  assert.deepEqual([leads.main.value, page.totalLeads], [1, 1]);

  const signups = await number(owner.token, { report: "registrations", eventWords: ["founders"], dateFrom: "2026-11-20" });
  assert.deepEqual([signups.main.value, valueOf(signups, "waiting for your approval"), signups.datesLeftOut, signups.period], [2, 1, true, null]);

  const links = await number(owner.token, { report: "sales_links", eventWords: ["textile"] });
  const own = (await call<{ salesBySource: Array<{ source: string | null; tickets: number }> }>(owner.token, `/api/organizer/event-analytics/${ids.expoEvent}`)).body;
  assert.deepEqual(links.chart?.rows, own.salesBySource.map((s) => ({ label: s.source ?? "", value: s.tickets })).sort((a, b) => b.value - a.value));
  assert.equal(links.main.value, 3);

  assert.equal((await number(owner.token, { report: "exhibitors" })).main.value, 0);
});

test("the question splits the number: by event, by ticket type, by day", async () => {
  assert.deepEqual((await number(owner.token, { report: "tickets", by: "event" })).chart?.rows, [{ label: "Founders Talk", value: 4 }, { label: "Surat Textile Expo", value: 4 }]);
  assert.deepEqual((await number(owner.token, { report: "tickets", by: "ticket_type", eventWords: ["textile"] })).chart?.rows, [{ label: "Entry", value: 3 }, { label: "VIP", value: 1 }]);
  const days = (await number(owner.token, { report: "money", by: "day", moneyFrom: "tickets", dateFrom: "2026-11-01", dateTo: "2026-11-05" })).chart;
  assert.deepEqual(days, { kind: "days", unit: "money", more: 0, rows: [{ label: "2026-11-01", value: 0 }, { label: "2026-11-02", value: 300 }, { label: "2026-11-03", value: 0 }, { label: "2026-11-04", value: 0 }, { label: "2026-11-05", value: 1000 }] });
  assert.equal(timeline([{ key: "2026-01-05", label: "", value: 2 }, { key: "2026-06-01", label: "", value: 3 }], "count", null, "2026-12-29")?.kind, "months");
  assert.deepEqual(periodAsked({ dateFrom: "2026-11-09", dateTo: "2026-11-01" }), { from: "2026-11-01", to: "2026-11-09" });
  assert.equal(periodAsked({ dateFrom: "2026-02-31", dateTo: null }), null);
});

test("a question that fits two events asks which one, and the pick does not ask the AI again", async () => {
  const which = await ask(owner.token, { eventWords: ["Surat"], report: "sales_links" });
  // The title counts more than the city, so the expo wins; a shared city alone does not.
  assert.equal(which.kind, "answer");
  const open = await ask(owner.token, { report: "sales_links" });
  assert.equal(open.kind, "which_event");
  if (open.kind !== "which_event") return;
  assert.deepEqual(open.events.map((e) => e.name).sort(), ["Founders Talk", "Surat Textile Expo"]);
  const sent = requests.length;
  const picked = await call<AskAnswer>(owner.token, "/api/organizer/ai/ask/event", { choice: open.choice, event: `event:${ids.talk}` });
  assert.equal(picked.body.kind === "answer" && picked.body.event, "Founders Talk");
  assert.equal(requests.length, sent);
  assert.equal((await number(owner.token, { eventWhen: "next" })).event, "Founders Talk");
});

test("no organizer reaches another's events, by name, by id or by asking for everything", async () => {
  const named = await ask(owner.token, { eventWords: ["Rival", "Summit"] });
  assert.equal(named.kind, "which_event");
  assert.ok(!JSON.stringify(named).includes("Rival Summit"));
  for (const report of ["tickets", "checkins", "money", "leads", "registrations", "sales_links", "exhibitors", "stalls"] as const) {
    const res = await call<AskAnswer>(owner.token, "/api/organizer/ai/ask/event", { choice: choose({ report }), event: `event:${ids.rivalTalk}` });
    assert.equal(res.body.kind, "no_event", report);
  }
  assert.equal((await number(rival.token, { report: "tickets" })).main.value, 9);
  assert.equal((await number(rival.token, { report: "money" })).main.value, 9000);
});

test("a team member without payments or leads access gets no money and no leads", async () => {
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: owner.userId, organizerId: owner.organizerId } });
  await prisma.organizerMembership.update({ where: { id: membership.id }, data: { role: "operations", customPermissions: ["dashboard:view", "event:view", "exhibition:view", "booking:view"] } });
  try {
    assert.deepEqual(await ask(owner.token, { report: "money" }), { kind: "no_permission", what: "payments" });
    assert.deepEqual(await ask(owner.token, { report: "leads" }), { kind: "no_permission", what: "leads" });
    assert.equal((await number(owner.token, { report: "tickets" })).main.value, 8);
    assert.ok(!JSON.stringify(await number(owner.token, { report: "sales_links", eventWords: ["textile"] })).includes("money"));
  } finally {
    await prisma.organizerMembership.update({ where: { id: membership.id }, data: { role: membership.role, customPermissions: membership.customPermissions ?? Prisma.DbNull } });
  }
});

test("only the question leaves the server, and the feature is off without a limit", async () => {
  requests = [];
  await askAloud(owner.token, { report: "tickets" });
  assert.equal(requests.length, 1);
  for (const secret of ["Surat Textile Expo", "Founders Talk", owner.organizerId, "example.com"]) assert.ok(!requests[0].includes(secret), secret);
  assert.deepEqual(await askAloud(owner.token, { report: "none" }), { kind: "cannot" });
  await limit(null);
  try {
    assert.deepEqual((await call<{ ask: boolean }>(owner.token, "/api/organizer/ai")).body.ask, false);
    assert.equal((await call(owner.token, "/api/organizer/ai/ask", { question: "How many tickets?" })).status, 503);
  } finally {
    await limit(100_000);
  }
});
