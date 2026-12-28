import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { createFeedbackToken, feedbackDueAt, isFeedbackDue, readFeedbackToken, runFeedbackRequestTick, summarizeRatings } from "../src/lib/eventFeedback";
import { renderNotificationTemplate } from "../src/lib/notificationTemplates";
import { runDispatcherTick } from "../src/lib/notificationDispatcher";

/**
 * After-event feedback: the timing and token rules (pure), who is asked and that it goes out once, the public
 * answer page behind the signed link, and the organizer's summary, CSV and on/off switch.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
let organizerToken: string;
let organizerId: string;
let organizerUserId: string;

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "feedback", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  organizerToken = organizer.token;
  organizerId = organizer.organizerId;
  organizerUserId = organizer.userId;
});

after(async () => {
  try {
    for (const eventId of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`event-feedback:${eventId}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`event-feedback:${eventId}:%`}`;
    }
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventFeedback.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventReminderRun.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventFeedback cleanup failed", error);
  } finally {
    await stop();
  }
});

async function newUser(label: string) {
  const user = await prisma.user.create({ data: { email: `feedback-${label}-${ts}@example.com`, passwordHash: "x", fullName: `Feedback ${label}` } });
  userIds.push(user.id);
  return user;
}

async function newEvent(label: string, extra: Record<string, unknown> = {}) {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId: organizerUserId, eventType: "CONFERENCE", title: `Feedback ${label} ${ts}`, status: "PUBLISHED", visibility: "public",
      startDate: day("2027-03-10"), endDate: day("2027-03-11"), timezone: "Asia/Kolkata", city: "Pune",
      ...extra,
    },
  });
  eventIds.push(event.id);
  return event;
}

async function issueTicket(eventId: string, userId: string, status: "ACTIVE" | "USED" | "REFUNDED", code: string) {
  let type = await prisma.eventTicketType.findFirst({ where: { eventId } });
  type ??= await prisma.eventTicketType.create({ data: { eventId, name: "Pass", price: 0, currency: "INR", capacity: 50, status: "ACTIVE" } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
  const order = await prisma.eventTicketOrder.create({ data: { eventId, userId, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" } });
  return prisma.eventTicket.create({ data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: type.id, userId, attendeeName: "Guest", attendeeEmail: `${code}-${ts}@example.com`, ticketCode: `${code}-${ts}`, qrTokenHash: `${code}-qr-${ts}`, status } });
}

const intentsFor = (eventId: string) =>
  prisma.$queryRaw<Array<{ idempotency_key: string; event_type: string; payload: Record<string, unknown> }>>`
    SELECT idempotency_key, event_type, payload FROM notification_intents WHERE idempotency_key LIKE ${`event-feedback:${eventId}:%`}`;

function organizerApi(path: string, method = "GET", body?: unknown, token = organizerToken) {
  return fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
}
function answer(token: string, rating: number, comment?: string | null) {
  return fetch(`${baseUrl}/api/public/event-feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, rating, comment }) });
}

test("the request goes out at 10 am the day after the last day, for two days; links are signed", () => {
  const event = { startDate: day("2027-03-10"), endDate: day("2027-03-11"), timezone: "Asia/Kolkata" };
  assert.equal(feedbackDueAt(event).toISOString(), "2027-03-12T04:30:00.000Z");
  assert.equal(feedbackDueAt({ ...event, endDate: null }).toISOString(), "2027-03-11T04:30:00.000Z", "a one-day event: the next morning");
  assert.equal(isFeedbackDue(event, new Date("2027-03-12T04:29:00Z")), false);
  assert.equal(isFeedbackDue(event, new Date("2027-03-12T04:30:00Z")), true);
  assert.equal(isFeedbackDue(event, new Date("2027-03-14T05:00:00Z")), false, "too late: skipped");

  const token = createFeedbackToken("event-1", "user-1");
  assert.deepEqual(readFeedbackToken(token), { eventId: "event-1", userId: "user-1" });
  const [payload, signature] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ e: "event-1", u: "user-2" })).toString("base64url");
  assert.equal(readFeedbackToken(`${forged}.${signature}`), null, "another person's id under the same signature");
  assert.equal(readFeedbackToken(`${payload}.x${signature.slice(1)}`), null);
  assert.equal(readFeedbackToken("nonsense"), null);

  assert.deepEqual(summarizeRatings([5, 4, 4, 2]), { count: 4, average: 3.8, distribution: [0, 1, 0, 2, 1] });
  assert.deepEqual(summarizeRatings([]), { count: 0, average: null, distribution: [0, 0, 0, 0, 0] });

  const rendered = renderNotificationTemplate({ eventType: "EVENT_FEEDBACK_REQUEST", entityId: "e1", payload: { title: "T", message: "M", actionUrl: `/feedback/${token}` } });
  assert.deepEqual(rendered?.template.channels, ["IN_APP", "EMAIL"]);
  assert.equal(rendered?.content.actionUrl, `/feedback/${token}`);
});

test("people who went are asked once; ticket holders who never came, refunds and unconfirmed seats are not", async () => {
  const event = await newEvent("main");
  const [scanned, noShow, refunded, confirmed, pending] = await Promise.all(["scanned", "noshow", "refunded", "confirmed", "pending"].map(newUser));
  await issueTicket(event.id, scanned.id, "USED", "fs");
  await issueTicket(event.id, noShow.id, "ACTIVE", "fn");
  await issueTicket(event.id, refunded.id, "REFUNDED", "fr");
  await prisma.eventRegistration.create({ data: { eventId: event.id, userId: confirmed.id, fullName: "Guest", email: confirmed.email, status: "CONFIRMED" } });
  await prisma.eventRegistration.create({ data: { eventId: event.id, userId: pending.id, fullName: "Guest", email: pending.email, status: "PENDING" } });

  // Another event that ended a day earlier is due already: the count below is of all events, so only this event's requests are checked.
  const earlier = await newEvent("earlier", { startDate: day("2027-03-09"), endDate: day("2027-03-10") });
  await prisma.eventRegistration.create({ data: { eventId: earlier.id, userId: confirmed.id, fullName: "Guest", email: confirmed.email, status: "CONFIRMED" } });

  assert.ok((await runFeedbackRequestTick(new Date("2027-03-12T04:00:00Z"), 500)) >= 1);
  assert.deepEqual(await intentsFor(event.id), [], "not yet");
  assert.ok((await runFeedbackRequestTick(new Date("2027-03-12T05:00:00Z"), 500)) >= 1);
  const sent = await intentsFor(event.id);
  assert.deepEqual(sent.map((row) => row.payload.userId).sort(), [scanned.id, confirmed.id].sort());
  assert.equal(sent[0].event_type, "EVENT_FEEDBACK_REQUEST");
  const link = String(sent.find((row) => row.payload.userId === scanned.id)!.payload.actionUrl);
  assert.match(link, /^\/feedback\/[\w-]+\.[\w-]+$/);
  assert.deepEqual(readFeedbackToken(link.slice("/feedback/".length)), { eventId: event.id, userId: scanned.id });

  // Ticking again never sends twice.
  await runFeedbackRequestTick(new Date("2027-03-12T06:00:00Z"), 500);
  assert.equal((await intentsFor(event.id)).length, 2);

  // The in-app notice exists (the type is in the database enum).
  for (let i = 0; i < 20 && !(await prisma.notification.findFirst({ where: { userId: scanned.id, type: "EVENT_FEEDBACK_REQUEST" } })); i += 1) {
    await runDispatcherTick("feedback-test-worker");
  }
  const notice = await prisma.notification.findFirst({ where: { userId: scanned.id, type: "EVENT_FEEDBACK_REQUEST" } });
  assert.equal(notice?.title, `How was ${event.title}?`);
});

test("an event with feedback switched off, a draft or a cancelled one asks nobody", async () => {
  const guest = await newUser("skip");
  const off = await newEvent("off", { feedbackEnabled: false });
  const draft = await newEvent("draft", { status: "DRAFT" });
  const cancelled = await newEvent("cancelled", { status: "CANCELLED" });
  for (const event of [off, draft, cancelled]) {
    await prisma.eventRegistration.create({ data: { eventId: event.id, userId: guest.id, fullName: "Guest", email: `${event.id}@example.com`, status: "CONFIRMED" } });
  }
  await runFeedbackRequestTick(new Date("2027-03-12T05:00:00Z"), 500);
  for (const event of [off, draft, cancelled]) assert.equal((await intentsFor(event.id)).length, 0, event.title);
});

test("the signed link lets an attendee answer and change their answer, and nothing else", async () => {
  const event = await newEvent("answer");
  const [attendee, stranger] = await Promise.all(["attendee", "stranger"].map(newUser));
  await issueTicket(event.id, attendee.id, "USED", "fa");
  const token = createFeedbackToken(event.id, attendee.id);

  const page = await fetch(`${baseUrl}/api/public/event-feedback?token=${encodeURIComponent(token)}`);
  const pageBody = await page.json();
  assert.equal(page.status, 200, JSON.stringify(pageBody));
  assert.equal(pageBody.event.title, event.title);
  assert.equal(pageBody.open, true);
  assert.equal(pageBody.answer, null);

  assert.equal((await answer(token, 6)).status, 400);
  assert.equal((await answer(token, 0)).status, 400);
  const first = await answer(token, 4, "  Great talks, long queue at the door.  ");
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal((await first.json()).answer.comment, "Great talks, long queue at the door.");
  const changed = await answer(token, 5, "");
  assert.equal(changed.status, 200);
  const stored = await prisma.eventFeedback.findMany({ where: { eventId: event.id } });
  assert.equal(stored.length, 1, "answering again replaces the earlier answer");
  assert.equal(stored[0].rating, 5);
  assert.equal(stored[0].comment, null);

  // A token for someone who did not go, a tampered one, and nonsense are all refused.
  assert.equal((await answer(createFeedbackToken(event.id, stranger.id), 1)).status, 404);
  assert.equal((await answer(token.slice(0, -2) + "xx", 1)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/public/event-feedback?token=short`)).status, 400);

  // Once the organizer switches feedback off, the page says it is closed and answers are refused.
  await prisma.event.update({ where: { id: event.id }, data: { feedbackEnabled: false } });
  const closed = await fetch(`${baseUrl}/api/public/event-feedback?token=${encodeURIComponent(token)}`);
  assert.equal((await closed.json()).open, false);
  assert.equal((await answer(token, 3)).status, 409);
});

test("the organizer sees the summary, exports the CSV and switches the request off; other organizers cannot", async () => {
  const event = await newEvent("organizer");
  const [a, b] = await Promise.all(["oa", "ob"].map(newUser));
  await prisma.eventFeedback.createMany({ data: [{ eventId: event.id, userId: a.id, rating: 5, comment: "Loved it, \"really\"" }, { eventId: event.id, userId: b.id, rating: 2 }] });

  const summary = await organizerApi(`/api/organizer/event-feedback?eventId=${event.id}`);
  const body = await summary.json();
  assert.equal(summary.status, 200, JSON.stringify(body));
  assert.equal(body.enabled, true);
  assert.deepEqual(body.summary, { count: 2, average: 3.5, distribution: [0, 1, 0, 0, 1] });
  assert.equal(body.requestAt, "2027-03-12T04:30:00.000Z");
  assert.equal(body.requestSent, null);
  assert.ok(body.responses.some((row: { name: string; rating: number }) => row.name === "Feedback oa" && row.rating === 5));

  const csv = await organizerApi(`/api/organizer/event-feedback/export.csv?eventId=${event.id}`);
  assert.equal(csv.status, 200);
  const text = await csv.text();
  assert.match(text, /^\uFEFF?"Name","Email","Rating","Comment","Answered on","Last changed"\r\n/);
  assert.match(text, /"Loved it, ""really"""/);

  const off = await organizerApi("/api/organizer/event-feedback/settings", "PUT", { eventId: event.id, enabled: false });
  assert.equal(off.status, 200);
  assert.equal((await off.json()).enabled, false);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).feedbackEnabled, false);

  const other = await bootstrapOrganizer(baseUrl, "feedback-other", ts);
  organizerIds.push(other.organizerId);
  userIds.push(other.userId);
  assert.equal((await organizerApi(`/api/organizer/event-feedback?eventId=${event.id}`, "GET", undefined, other.token)).status, 404);
  assert.equal((await organizerApi(`/api/organizer/event-feedback/export.csv?eventId=${event.id}`, "GET", undefined, other.token)).status, 404);
  assert.equal((await organizerApi("/api/organizer/event-feedback/settings", "PUT", { eventId: event.id, enabled: true }, other.token)).status, 404);
});
