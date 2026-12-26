import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { PUBLIC_RATING_MIN } from "../src/lib/eventFeedback";

/**
 * The public average rating: hidden until the organizer turns it on and enough people answered; then on the event
 * page and the event list. Only the organizer of the event can switch it.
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
  const organizer = await bootstrapOrganizer(baseUrl, "public-rating", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  organizerToken = organizer.token;
  organizerId = organizer.organizerId;
  organizerUserId = organizer.userId;
});

after(async () => {
  try {
    await prisma.eventFeedback.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventPublicRating cleanup failed", error);
  } finally {
    await stop();
  }
});

function organizerApi(path: string, method = "GET", body?: unknown, token = organizerToken) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `public-rating:${Math.random()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function rate(eventId: string, ratings: number[]) {
  for (const [index, rating] of ratings.entries()) {
    const user = await prisma.user.create({ data: { email: `public-rating-${eventId.slice(0, 8)}-${userIds.length}-${index}-${ts}@example.com`, passwordHash: "x", fullName: `Rater ${index}` } });
    userIds.push(user.id);
    await prisma.eventFeedback.create({ data: { eventId, userId: user.id, rating } });
  }
}

async function publicRating(eventId: string) {
  const res = await fetch(`${baseUrl}/api/public/events/${eventId}`);
  assert.equal(res.status, 200);
  return ((await res.json()) as { event: { rating: unknown; ratingPublic?: unknown } }).event;
}

async function listedRating(title: string, eventId: string) {
  const res = await fetch(`${baseUrl}/api/public/events?q=${encodeURIComponent(title)}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { events: Array<{ id: string; rating: unknown }> };
  const row = body.events.find((event) => event.id === eventId);
  assert.ok(row, "the event is listed");
  return row.rating;
}

test("the rating is hidden until the organizer shows it, and until enough people answered", async () => {
  const title = `Public rating meetup ${ts}`;
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId: organizerUserId, eventType: "CONFERENCE", title, status: "PUBLISHED", visibility: "public",
      startDate: day(10), endDate: day(11), timezone: "Asia/Kolkata", city: "Pune", venue: "Hall 1",
    },
  });
  eventIds.push(event.id);
  await rate(event.id, [5, 4, 4, 5]);

  const before = await publicRating(event.id);
  assert.equal(before.rating, null, "off by default");
  assert.equal(before.ratingPublic, undefined, "the switch itself is not public");

  const overview = await (await organizerApi(`/api/organizer/event-feedback?eventId=${event.id}`)).json() as { ratingPublic: boolean; publicRatingMin: number };
  assert.equal(overview.ratingPublic, false);
  assert.equal(overview.publicRatingMin, PUBLIC_RATING_MIN);

  const on = await organizerApi("/api/organizer/event-feedback/settings", "PUT", { eventId: event.id, ratingPublic: true });
  assert.equal(on.status, 200);
  assert.deepEqual(await on.json(), { enabled: true, ratingPublic: true }, "the request switch is left alone");

  assert.equal((await publicRating(event.id)).rating, null, `fewer than ${PUBLIC_RATING_MIN} answers stay private`);

  await rate(event.id, [3]);
  assert.deepEqual((await publicRating(event.id)).rating, { average: 4.2, count: 5 });
  assert.deepEqual(await listedRating(title, event.id), { average: 4.2, count: 5 });

  const off = await organizerApi("/api/organizer/event-feedback/settings", "PUT", { eventId: event.id, ratingPublic: false });
  assert.deepEqual(await off.json(), { enabled: true, ratingPublic: false });
  assert.equal((await publicRating(event.id)).rating, null);
  assert.equal(await listedRating(title, event.id), null);
});

test("the switch needs something to change, and only the event's organizer can flip it", async () => {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId: organizerUserId, eventType: "CONFERENCE", title: `Public rating guard ${ts}`, status: "PUBLISHED", visibility: "public",
      startDate: day(10), endDate: day(11), timezone: "Asia/Kolkata", city: "Pune",
    },
  });
  eventIds.push(event.id);
  assert.equal((await organizerApi("/api/organizer/event-feedback/settings", "PUT", { eventId: event.id })).status, 400);
  assert.equal((await organizerApi("/api/organizer/event-feedback/settings", "PUT", { eventId: event.id, ratingPublic: "yes" })).status, 400);

  const other = await bootstrapOrganizer(baseUrl, "public-rating-other", ts);
  organizerIds.push(other.organizerId);
  userIds.push(other.userId);
  assert.equal((await organizerApi("/api/organizer/event-feedback/settings", "PUT", { eventId: event.id, ratingPublic: true }, other.token)).status, 404);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).ratingPublic, false);
});
