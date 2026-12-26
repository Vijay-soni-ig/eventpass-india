import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * The organizer's rating on their public profile: rolls up only events that show a public rating themselves
 * (switched on, enough answers), weighted by answers.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
let organizerId: string;
let organizerUserId: string;

const day = (offsetDays: number) => new Date(`${new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "organizer-rating", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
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
    console.error("organizerPublicRating cleanup failed", error);
  } finally {
    await stop();
  }
});


async function rate(eventId: string, ratings: number[]) {
  for (const [index, rating] of ratings.entries()) {
    const user = await prisma.user.create({ data: { email: `organizer-rating-${eventId.slice(0, 8)}-${userIds.length}-${index}-${ts}@example.com`, passwordHash: "x", fullName: `Rater ${index}` } });
    userIds.push(user.id);
    await prisma.eventFeedback.create({ data: { eventId, userId: user.id, rating } });
  }
}




async function newEvent(label: string, extra: Record<string, unknown> = {}) {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId: organizerUserId, eventType: "CONFERENCE", title: `Organizer rating ${label} ${ts}`, status: "COMPLETED", visibility: "public",
      startDate: day(-20), endDate: day(-19), timezone: "Asia/Kolkata", city: "Pune", ratingPublic: true,
      ...extra,
    },
  });
  eventIds.push(event.id);
  return event;
}

test("the profile shows a rating only from events that show theirs, weighted by answers", async () => {
  const slug = `organizer-rating-${ts}`;
  await prisma.organizer.update({ where: { id: organizerId }, data: { slug, publicProfileEnabled: true } });
  const profileRating = async () => {
    const res = await fetch(`${baseUrl}/api/public/organizers/${slug}`);
    assert.equal(res.status, 200);
    return ((await res.json()) as { organizer: { rating: unknown } }).organizer.rating;
  };

  assert.equal(await profileRating(), null, "no events rated yet");

  const big = await newEvent("big");
  await rate(big.id, [5, 5, 4, 4, 5, 5]); // 28 / 6
  const small = await newEvent("small");
  await rate(small.id, [1, 1, 1]); // under the minimum: its own rating isn't public, so it doesn't count
  const hidden = await newEvent("hidden", { ratingPublic: false });
  await rate(hidden.id, [1, 1, 1, 1, 1]);
  const privateEvent = await newEvent("private", { visibility: "private" });
  await rate(privateEvent.id, [1, 1, 1, 1, 1]);

  assert.deepEqual(await profileRating(), { average: 4.7, count: 6, events: 1 });

  const second = await newEvent("second");
  await rate(second.id, [3, 3, 3, 3]);
  await rate(second.id, [4]); // 16 / 5
  // (28 + 16) / 11 = 4.0
  assert.deepEqual(await profileRating(), { average: 4, count: 11, events: 2 });

  await prisma.event.update({ where: { id: second.id }, data: { ratingPublic: false } });
  assert.deepEqual(await profileRating(), { average: 4.7, count: 6, events: 1 });
});
