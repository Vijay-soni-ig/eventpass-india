import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { FEATURED_MAX, createFeedbackToken, publicFirstName } from "../src/lib/eventFeedback";

/**
 * "What people said": the organizer picks up to FEATURED_MAX comments for the event page; the page shows them with a
 * first name and last initial; a picked comment that changes is taken off until picked again.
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

const day = (offsetDays: number) => new Date(`${new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "testimonials", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  organizerToken = organizer.token;
  organizerId = organizer.organizerId;
  organizerUserId = organizer.userId;
});

after(async () => {
  try {
    await prisma.eventFeedback.deleteMany({ where: { eventId: { in: eventIds } } });
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventTestimonials cleanup failed", error);
  } finally {
    await stop();
  }
});

function organizerApi(path: string, method = "GET", body?: unknown, token = organizerToken) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `testimonials:${Math.random()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}





async function issueUsedTicket(eventId: string, userId: string) {
  const type = await prisma.eventTicketType.create({ data: { eventId, name: "Pass", price: 0, currency: "INR", capacity: 5, status: "ACTIVE" } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
  const order = await prisma.eventTicketOrder.create({ data: { eventId, userId, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" } });
  await prisma.eventTicket.create({ data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: type.id, userId, attendeeName: "Guest", attendeeEmail: `quote-${ts}@example.com`, ticketCode: `quote-${ts}`, qrTokenHash: `quote-qr-${ts}`, status: "USED" } });
}

async function answer(eventId: string, fullName: string, rating: number, comment: string | null) {
  const user = await prisma.user.create({ data: { email: `testimonials-${userIds.length}-${ts}@example.com`, passwordHash: "x", fullName } });
  userIds.push(user.id);
  return prisma.eventFeedback.create({ data: { eventId, userId: user.id, rating, comment } });
}

const feature = (feedbackId: string, featured: boolean, token = organizerToken) => organizerApi(`/api/organizer/event-feedback/responses/${feedbackId}/featured`, "PUT", { featured }, token);
const shown = async (eventId: string) => ((await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json()) as { event: { testimonials: Array<{ comment: string; name: string | null; rating: number }> } }).event.testimonials;

test("names are shortened to a first name and last initial", () => {
  assert.equal(publicFirstName("Asha Kulkarni"), "Asha K.");
  assert.equal(publicFirstName("  ravi  shankar  iyer "), "ravi I.");
  assert.equal(publicFirstName("Meera"), "Meera");
  assert.equal(publicFirstName(""), null);
  assert.equal(publicFirstName(null), null);
});

test("the organizer picks comments for the event page, up to the limit; others and empty ones stay private", async () => {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId: organizerUserId, eventType: "CONFERENCE", title: `Testimonials ${ts}`, status: "COMPLETED", visibility: "public",
      startDate: day(-10), endDate: day(-9), timezone: "Asia/Kolkata", city: "Pune",
    },
  });
  eventIds.push(event.id);
  const great = await answer(event.id, "Asha Kulkarni", 5, "Loved the workshops.");
  const silent = await answer(event.id, "Ravi Iyer", 4, null);
  assert.deepEqual(await shown(event.id), [], "nothing until the organizer picks");

  assert.equal((await feature(great.id, true)).status, 200);
  assert.equal((await feature(silent.id, true)).status, 400, "an answer without a comment can't be shown");
  assert.deepEqual(await shown(event.id), [{ id: great.id, rating: 5, comment: "Loved the workshops.", name: "Asha K.", reply: null }]);

  const overview = await (await organizerApi(`/api/organizer/event-feedback?eventId=${event.id}`)).json() as { featuredMax: number; responses: Array<{ id: string; featured: boolean }> };
  assert.equal(overview.featuredMax, FEATURED_MAX);
  assert.equal(overview.responses.find((row) => row.id === great.id)?.featured, true);
  assert.equal(overview.responses.find((row) => row.id === silent.id)?.featured, false);

  const more = [];
  for (let index = 1; index < FEATURED_MAX; index += 1) more.push(await answer(event.id, `Guest ${index}`, 4, `Comment ${index}`));
  for (const row of more) assert.equal((await feature(row.id, true)).status, 200);
  const extra = await answer(event.id, "One More", 3, "Too crowded.");
  assert.equal((await feature(extra.id, true)).status, 409, `no more than ${FEATURED_MAX}`);
  assert.equal((await shown(event.id)).length, FEATURED_MAX);

  assert.equal((await feature(more[0].id, false)).status, 200);
  assert.equal((await feature(extra.id, true)).status, 200);
  assert.equal((await shown(event.id)).some((row) => row.comment === "Too crowded."), true);

  const other = await bootstrapOrganizer(baseUrl, "testimonials-other", ts);
  organizerIds.push(other.organizerId);
  userIds.push(other.userId);
  assert.equal((await feature(great.id, false, other.token)).status, 404, "another organizer can't touch it");
  assert.equal((await feature("not-a-uuid", true)).status, 404);
  assert.equal((await organizerApi(`/api/organizer/event-feedback/responses/${great.id}/featured`, "PUT", { featured: "yes" })).status, 400);
});

test("a picked comment that the person changes is taken off; a rating-only change keeps it", async () => {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId: organizerUserId, eventType: "CONFERENCE", title: `Testimonials edit ${ts}`, status: "COMPLETED", visibility: "public",
      startDate: day(-3), endDate: day(-2), timezone: "Asia/Kolkata", city: "Pune",
    },
  });
  eventIds.push(event.id);
  const row = await answer(event.id, "Asha Kulkarni", 5, "Great talks.");
  await issueUsedTicket(event.id, row.userId);
  assert.equal((await feature(row.id, true)).status, 200);

  const token = createFeedbackToken(event.id, row.userId);
  const send = (rating: number, comment: string) => fetch(`${baseUrl}/api/public/event-feedback`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `testimonials:${Math.random()}` }, body: JSON.stringify({ token, rating, comment }),
  });
  assert.equal((await send(4, "Great talks.")).status, 200);
  assert.equal((await shown(event.id)).length, 1, "same words: still shown");
  assert.equal((await send(4, "Great talks, long queue.")).status, 200);
  assert.deepEqual(await shown(event.id), [], "new words wait for the organizer");
});
