import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * "How was it?" on the event page (/api/my-event-feedback): only people who went, only after the event and for
 * 30 days, only while the organizer collects feedback, and only their own answer, which the email link shares.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
let organizerId: string;
let organizerUserId: string;

const daysFromNow = (days: number) => new Date(`${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`);
const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `my-feedback:${Math.random()}` });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "my-feedback", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  organizerId = organizer.organizerId;
  organizerUserId = organizer.userId;
});

after(async () => {
  try {
    await prisma.eventFeedback.deleteMany({ where: { eventId: { in: eventIds } } });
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
    console.error("eventFeedbackMine cleanup failed", error);
  } finally {
    await stop();
  }
});

async function visitor(label: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `my-feedback-signup:${label}:${ts}` },
    body: JSON.stringify({ email: `my-feedback-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `My feedback ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id };
}

async function newEvent(label: string, startDays: number, endDays: number, extra: Record<string, unknown> = {}) {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId: organizerUserId, eventType: "CONFERENCE", title: `My feedback ${label} ${ts}`, status: "PUBLISHED", visibility: "public",
      startDate: daysFromNow(startDays), endDate: daysFromNow(endDays), timezone: "Asia/Kolkata", city: "Pune",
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

const mine = (token: string, eventId: string) => fetch(`${baseUrl}/api/my-event-feedback/${eventId}`, { headers: auth(token) });
const rate = (token: string, eventId: string, body: unknown) => fetch(`${baseUrl}/api/my-event-feedback/${eventId}`, { method: "PUT", headers: auth(token), body: JSON.stringify(body) });

test("someone who went rates the event on its page after it ends, and can change the answer", async () => {
  const event = await newEvent("open", -4, -3);
  const went = await visitor("went");
  await issueTicket(event.id, went.userId, "USED", "went");

  assert.deepEqual(await (await mine(went.token, event.id)).json(), { canRate: true, open: true, answer: null });
  const saved = await rate(went.token, event.id, { rating: 4, comment: "  Great talks  " });
  assert.equal(saved.status, 200);
  assert.deepEqual(((await saved.json()) as { answer: { rating: number; comment: string } }).answer.comment, "Great talks");

  assert.equal((await rate(went.token, event.id, { rating: 5, comment: "" })).status, 200);
  const rows = await prisma.eventFeedback.findMany({ where: { eventId: event.id } });
  assert.equal(rows.length, 1, "one answer per person, replaced");
  assert.equal(rows[0].rating, 5);
  assert.equal(rows[0].comment, null);
  const after = (await (await mine(went.token, event.id)).json()) as { answer: { rating: number } };
  assert.equal(after.answer.rating, 5);

  assert.equal((await rate(went.token, event.id, { rating: 0 })).status, 400);
  assert.equal((await rate(went.token, event.id, { rating: 3, userId: "someone-else" })).status, 400, "no extra fields");
});

test("people who didn't go, events not over, feedback switched off: nothing to rate", async () => {
  const past = await newEvent("past", -4, -3);
  const future = await newEvent("future", 5, 6);
  const off = await newEvent("off", -4, -3, { feedbackEnabled: false });
  const holder = await visitor("holder");
  const refunded = await visitor("refunded");
  const unscanned = await visitor("unscanned");
  await issueTicket(past.id, refunded.userId, "REFUNDED", "refunded");
  await issueTicket(past.id, unscanned.userId, "ACTIVE", "unscanned");
  await issueTicket(future.id, holder.userId, "USED", "holder-future");
  await issueTicket(off.id, holder.userId, "USED", "holder-off");

  const hidden = { canRate: false, open: false, answer: null };
  for (const [who, eventId] of [[refunded, past.id], [unscanned, past.id], [holder, future.id], [holder, off.id]] as const) {
    assert.deepEqual(await (await mine(who.token, eventId)).json(), hidden);
    assert.equal((await rate(who.token, eventId, { rating: 5 })).status, 403);
  }
  assert.equal(await prisma.eventFeedback.count({ where: { eventId: { in: [past.id, future.id, off.id] } } }), 0);
});

test("after 30 days the answer stays readable but can't change; strangers and bad ids get 404; signed out gets 401", async () => {
  const old = await newEvent("old", -45, -44);
  const went = await visitor("old");
  await issueTicket(old.id, went.userId, "USED", "old");
  await prisma.eventFeedback.create({ data: { eventId: old.id, userId: went.userId, rating: 3, comment: "Fine" } });

  const body = (await (await mine(went.token, old.id)).json()) as { canRate: boolean; open: boolean; answer: { rating: number } };
  assert.equal(body.canRate, true);
  assert.equal(body.open, false);
  assert.equal(body.answer.rating, 3);
  assert.equal((await rate(went.token, old.id, { rating: 5 })).status, 409);

  assert.equal((await mine(went.token, "not-a-uuid")).status, 404);
  assert.equal((await mine(went.token, "00000000-0000-4000-8000-000000000000")).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/my-event-feedback/${old.id}`)).status, 401);
});
