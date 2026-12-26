import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { renderNotificationTemplate } from "../src/lib/notificationTemplates";
import { isOptionalEmailType } from "../src/lib/emailUnsubscribe";

/**
 * After the rating: the commenter hears about the organizer's reply, the Feedback page shows how the rating changed
 * (by day, by ticket type, across the dates of a repeat), and "Find organizers" lists every organizer city.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
const paymentIds: string[] = [];
const seriesIds: string[] = [];
let organizer: Awaited<ReturnType<typeof bootstrapOrganizer>>;

const day = (offsetDays: number) => new Date(`${new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  organizer = await bootstrapOrganizer(baseUrl, "replytrend", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
});

after(async () => {
  try {
    for (const eventId of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE entity_id = ${eventId})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE entity_id = ${eventId}`;
    }
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventFeedback.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventSeries.deleteMany({ where: { id: { in: seriesIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("feedbackReplyTrend cleanup failed", error);
  } finally {
    await stop();
  }
});

function api(path: string, method = "GET", body?: unknown, token = organizer.token) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `replytrend:${Math.random()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function newEvent(label: string, extra: Record<string, unknown> = {}) {
  const event = await prisma.event.create({
    data: {
      organizerId: organizer.organizerId, ownerId: organizer.userId, eventType: "CONFERENCE", title: `Trend ${label} ${ts}`, status: "COMPLETED", visibility: "public",
      startDate: day(-10), endDate: day(-9), timezone: "Asia/Kolkata", city: "Pune",
      ...extra,
    },
  });
  eventIds.push(event.id);
  return event;
}

async function person() {
  const user = await prisma.user.create({ data: { email: `replytrend-${userIds.length}-${ts}@example.com`, passwordHash: "x", fullName: "Asha Kulkarni" } });
  userIds.push(user.id);
  return user;
}

async function answer(eventId: string, rating: number, comment: string | null = null, createdAt?: Date, userId?: string) {
  const id = userId ?? (await person()).id;
  return prisma.eventFeedback.create({ data: { eventId, userId: id, rating, comment, ...(createdAt ? { createdAt } : {}) } });
}

async function ticket(eventId: string, userId: string, typeId: string, status: "ACTIVE" | "USED" | "REFUNDED" = "USED") {
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
  paymentIds.push(payment.id);
  const order = await prisma.eventTicketOrder.create({ data: { eventId, userId, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" } });
  const key = `${paymentIds.length}${ts}`;
  await prisma.eventTicket.create({ data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: typeId, userId, attendeeName: "Asha", attendeeEmail: `t${key}@example.com`, ticketCode: `TRD${key}`.slice(0, 20), qrTokenHash: `trend-qr-${key}`, status } });
}

const intents = (eventId: string, type: string) => prisma.$queryRaw<Array<{ idempotency_key: string; payload: Record<string, unknown> }>>`
  SELECT idempotency_key, payload FROM notification_intents WHERE entity_id = ${eventId} AND event_type = ${type}`;

test("the commenter is told once when the organizer replies; edits and removal tell nobody", async () => {
  const event = await newEvent("reply");
  const row = await answer(event.id, 4, "Loved the talks");
  await prisma.eventFeedback.update({ where: { id: row.id }, data: { featuredAt: new Date() } });
  const reply = (text: string | null) => api(`/api/organizer/event-feedback/responses/${row.id}/reply`, "PUT", { reply: text });

  assert.equal((await reply("Thank you for coming!")).status, 200);
  let sent = await intents(event.id, "EVENT_FEEDBACK_REPLY");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.userId, row.userId, "only the person who wrote the comment");
  assert.match(String(sent[0].payload.message), /"Thank you for coming!"/);
  assert.equal(sent[0].payload.actionUrl, `/event/${event.id}#reviews`);
  const firstTime = (await prisma.eventFeedback.findUniqueOrThrow({ where: { id: row.id } })).repliedAt;

  assert.equal((await reply("Thank you so much for coming!")).status, 200);
  sent = await intents(event.id, "EVENT_FEEDBACK_REPLY");
  assert.equal(sent.length, 1, "editing the reply does not send it again");
  assert.deepEqual((await prisma.eventFeedback.findUniqueOrThrow({ where: { id: row.id } })).repliedAt, firstTime);

  assert.equal((await reply(null)).status, 200);
  assert.equal((await intents(event.id, "EVENT_FEEDBACK_REPLY")).length, 1, "removing the reply tells nobody");
  assert.equal((await reply("Back again, thank you!")).status, 200);
  assert.equal((await intents(event.id, "EVENT_FEEDBACK_REPLY")).length, 2, "a new reply after removal is news again");

  assert.equal(isOptionalEmailType("EVENT_FEEDBACK_REPLY"), true);
  const rendered = renderNotificationTemplate({ eventType: "EVENT_FEEDBACK_REPLY", entityId: event.id, payload: sent[0].payload });
  assert.deepEqual(rendered?.template.channels, ["IN_APP", "EMAIL"]);
});

test("a reply to a comment that is not shown links to the event page itself", async () => {
  const event = await newEvent("reply-hidden");
  const row = await answer(event.id, 3, "It was fine");
  assert.equal((await api(`/api/organizer/event-feedback/responses/${row.id}/reply`, "PUT", { reply: "Thanks, we'll do better" })).status, 200);
  const sent = await intents(event.id, "EVENT_FEEDBACK_REPLY");
  assert.equal(sent[0].payload.actionUrl, `/event/${event.id}`);
});

type Trend = {
  overTime: Array<{ day: string; count: number; average: number }>;
  byTicketType: Array<{ id: string; name: string; count: number; average: number }>;
  noTicket: number;
  seriesDates: Array<{ eventId: string; count: number; average: number | null; current: boolean }>;
};
const trendOf = async (eventId: string) => ((await (await api(`/api/organizer/event-feedback?eventId=${eventId}`)).json()) as { trend: Trend }).trend;

test("the trend groups answers by the day they came in, where the event is", async () => {
  const event = await newEvent("days");
  // 17:30 UTC is 23:00 on the 2nd in India; 19:00 UTC on the same UTC day is already 00:30 on the 3rd there.
  await answer(event.id, 5, null, new Date("2030-03-02T17:30:00Z"));
  await answer(event.id, 4, null, new Date("2030-03-02T05:00:00Z"));
  await answer(event.id, 2, null, new Date("2030-03-02T19:00:00Z"));
  const trend = await trendOf(event.id);
  assert.deepEqual(trend.overTime, [
    { day: "2030-03-02", count: 2, average: 4.5 },
    { day: "2030-03-03", count: 1, average: 2 },
  ]);
  assert.deepEqual(trend.seriesDates, [], "not part of a series");
});

test("the trend by ticket type counts each person in every type they held; refunds don't count", async () => {
  const event = await newEvent("types");
  const general = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "General", price: 0, currency: "INR", capacity: 50, status: "ACTIVE" } });
  const vip = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "VIP", price: 0, currency: "INR", capacity: 50, status: "ACTIVE" } });
  const a = await person(); const b = await person(); const c = await person(); const d = await person(); const e = await person();
  await ticket(event.id, a.id, general.id); await answer(event.id, 3, null, undefined, a.id);
  await ticket(event.id, b.id, general.id, "ACTIVE"); await answer(event.id, 4, null, undefined, b.id);
  await ticket(event.id, c.id, vip.id); await ticket(event.id, c.id, general.id); await answer(event.id, 5, null, undefined, c.id);
  await ticket(event.id, d.id, vip.id, "REFUNDED"); await answer(event.id, 1, null, undefined, d.id);
  await answer(event.id, 2, null, undefined, e.id);
  const trend = await trendOf(event.id);
  assert.deepEqual(trend.byTicketType, [
    { id: general.id, name: "General", count: 3, average: 4 },
    { id: vip.id, name: "VIP", count: 1, average: 5 },
  ]);
  assert.equal(trend.noTicket, 2, "the refunded person and the one without a ticket");
});

test("each date of a repeating event shows its own rating, oldest first", async () => {
  const first = await newEvent("series-1", { startDate: day(-30), endDate: day(-30) });
  const second = await newEvent("series-2", { startDate: day(-20), endDate: day(-20) });
  const third = await newEvent("series-3", { startDate: day(5), endDate: day(5), status: "PUBLISHED" });
  const series = await prisma.eventSeries.create({ data: { organizerId: organizer.organizerId, name: `Trend series ${ts}`, createdByUserId: organizer.userId } });
  seriesIds.push(series.id);
  await prisma.eventSeriesEvent.createMany({ data: [
    { seriesId: series.id, eventId: second.id, position: 1 },
    { seriesId: series.id, eventId: first.id, position: 0 },
    { seriesId: series.id, eventId: third.id, position: 2 },
  ] });
  await answer(first.id, 3); await answer(first.id, 2);
  await answer(second.id, 5); await answer(second.id, 4);
  const trend = await trendOf(second.id);
  assert.deepEqual(trend.seriesDates.map(({ eventId, count, average, current }) => ({ eventId, count, average, current })), [
    { eventId: first.id, count: 2, average: 2.5, current: false },
    { eventId: second.id, count: 2, average: 4.5, current: true },
    { eventId: third.id, count: 0, average: null, current: false },
  ]);
});

test("Find organizers lists every organizer city, not only cities with events", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "replytrend-city", ts);
  organizerIds.push(owner.organizerId);
  userIds.push(owner.userId);
  const city = `Trendpur${ts}`;
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { city: `${city} `, publicProfileEnabled: true } });
  await prisma.organizer.update({ where: { id: organizer.organizerId }, data: { city: city.toLowerCase(), publicProfileEnabled: true } });
  const body = (await (await fetch(`${baseUrl}/api/public/organizer-cities`)).json()) as { cities: Array<{ city: string; count: number }> };
  const found = body.cities.filter((entry) => entry.city.toLowerCase() === city.toLowerCase());
  assert.equal(found.length, 1, "spellings merged");
  assert.equal(found[0].count, 2);

  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { publicProfileEnabled: false } });
  const after = (await (await fetch(`${baseUrl}/api/public/organizer-cities`)).json()) as { cities: Array<{ city: string; count: number }> };
  assert.equal(after.cities.find((entry) => entry.city.toLowerCase() === city.toLowerCase())?.count, 1, "hidden profiles don't count");
});
