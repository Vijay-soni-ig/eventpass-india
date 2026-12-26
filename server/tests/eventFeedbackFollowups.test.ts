import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import {
  FEEDBACK_REMINDER_RUN_KIND, FEEDBACK_RUN_KIND, REPLY_MAX, createFeedbackToken, feedbackDueAt, feedbackReminderDueAt,
  isFeedbackReminderDue, runFeedbackReminderTick,
} from "../src/lib/eventFeedback";
import { sortByRating } from "../src/lib/publicEventSort";

/**
 * What follows a rating: one reminder to people who have not answered, the organizer's public reply under a shown
 * comment, reporting a shown comment to the platform team, and "Top rated" / "Rated 4+" in the events list.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
let organizer: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let otherOrganizer: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let visitorToken: string;
let adminToken: string;

const isoDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
const day = (offsetDays: number) => new Date(`${new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  organizer = await bootstrapOrganizer(baseUrl, "followups", ts);
  otherOrganizer = await bootstrapOrganizer(baseUrl, "followups-other", ts);
  const visitor = await bootstrapOrganizer(baseUrl, "followups-visitor", ts);
  for (const row of [organizer, otherOrganizer, visitor]) {
    organizerIds.push(row.organizerId);
    userIds.push(row.userId);
  }
  visitorToken = visitor.token;
  const signup = await (await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `followups-admin:${ts}` },
    body: JSON.stringify({ email: `followups-admin-${ts}@example.com`, password: "TestPassword123!", fullName: "Followups Admin", userType: "visitor" }),
  })).json() as { token: string; user: { id: string } };
  userIds.push(signup.user.id);
  await prisma.user.update({ where: { id: signup.user.id }, data: { platformRole: "super_admin" } });
  adminToken = signup.token;
});

after(async () => {
  try {
    for (const eventId of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`event-feedback%:${eventId}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`event-feedback%:${eventId}:%`}`;
    }
    await prisma.eventFeedbackReport.deleteMany({ where: { feedback: { eventId: { in: eventIds } } } });
    await prisma.eventFeedback.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventReminderRun.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventFeedbackFollowups cleanup failed", error);
  } finally {
    await stop();
  }
});

function api(path: string, method = "GET", body?: unknown, token?: string) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "X-Test-Rate-Limit-Key": `followups:${Math.random()}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function newUser(label: string, fullName = `Followups ${label}`) {
  const user = await prisma.user.create({ data: { email: `followups-${label}-${userIds.length}-${ts}@example.com`, passwordHash: "x", fullName } });
  userIds.push(user.id);
  return user;
}

async function newEvent(label: string, extra: Record<string, unknown> = {}, owner = organizer) {
  const event = await prisma.event.create({
    data: {
      organizerId: owner.organizerId, ownerId: owner.userId, eventType: "CONFERENCE", title: `Followups ${label} ${ts}`, status: "COMPLETED", visibility: "public",
      startDate: day(-10), endDate: day(-9), timezone: "Asia/Kolkata", city: "Pune",
      ...extra,
    },
  });
  eventIds.push(event.id);
  return event;
}

async function answer(eventId: string, rating: number, comment: string | null, fullName = "Asha Kulkarni") {
  const user = await newUser("answer", fullName);
  return prisma.eventFeedback.create({ data: { eventId, userId: user.id, rating, comment } });
}

const testimonials = async (eventId: string) =>
  ((await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json()) as { event: { testimonials: Array<{ id: string; comment: string; reply: string | null }> } }).event.testimonials;
const feature = (feedbackId: string, featured: boolean, token = organizer.token) => api(`/api/organizer/event-feedback/responses/${feedbackId}/featured`, "PUT", { featured }, token);
const reply = (feedbackId: string, text: string | null, token = organizer.token) => api(`/api/organizer/event-feedback/responses/${feedbackId}/reply`, "PUT", { reply: text }, token);
const report = (feedbackId: string, reason = "offensive", token: string | undefined = visitorToken, details?: string) =>
  api("/api/event-feedback-reports", "POST", { feedbackId, reason, ...(details ? { details } : {}) }, token);

test("the reminder goes out three days after the request, for two days", () => {
  const event = { startDate: isoDay("2027-05-10"), endDate: isoDay("2027-05-11"), timezone: "Asia/Kolkata" };
  assert.equal(feedbackDueAt(event).toISOString(), "2027-05-12T04:30:00.000Z");
  assert.equal(feedbackReminderDueAt(event).toISOString(), "2027-05-15T04:30:00.000Z");
  assert.equal(isFeedbackReminderDue(event, new Date("2027-05-15T04:29:00Z")), false);
  assert.equal(isFeedbackReminderDue(event, new Date("2027-05-15T04:30:00Z")), true);
  assert.equal(isFeedbackReminderDue(event, new Date("2027-05-17T05:00:00Z")), false, "too late: skipped");
});

test("only people who were asked and have not answered get the one reminder", async () => {
  const event = await newEvent("reminder", { status: "PUBLISHED", startDate: isoDay("2027-05-10"), endDate: isoDay("2027-05-11") });
  const [quiet, answered] = [await newUser("quiet"), await newUser("answered")];
  for (const user of [quiet, answered]) {
    await prisma.eventRegistration.create({ data: { eventId: event.id, userId: user.id, fullName: "Guest", email: user.email, status: "CONFIRMED" } });
  }
  await prisma.eventFeedback.create({ data: { eventId: event.id, userId: answered.id, rating: 4 } });
  const reminders = () => prisma.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
    SELECT payload FROM notification_intents WHERE idempotency_key LIKE ${`event-feedback-reminder:${event.id}:%`}`;

  const due = new Date("2027-05-15T05:00:00Z");
  await runFeedbackReminderTick(due, 500);
  assert.equal((await reminders()).length, 0, "no reminder without the first request");

  await prisma.eventReminderRun.create({ data: { eventId: event.id, kind: FEEDBACK_RUN_KIND, recipients: 2 } });
  await runFeedbackReminderTick(new Date("2027-05-15T04:00:00Z"), 500);
  assert.equal((await reminders()).length, 0, "not yet");
  await runFeedbackReminderTick(due, 500);
  const sent = await reminders();
  assert.deepEqual(sent.map((row) => row.payload.userId), [quiet.id]);
  assert.equal(String(sent[0].payload.actionUrl), `/feedback/${createFeedbackToken(event.id, quiet.id)}`);
  const run = await prisma.eventReminderRun.findUnique({ where: { eventId_kind: { eventId: event.id, kind: FEEDBACK_REMINDER_RUN_KIND } } });
  assert.equal(run?.recipients, 1);

  await runFeedbackReminderTick(new Date("2027-05-15T07:00:00Z"), 500);
  assert.equal((await reminders()).length, 1, "never twice");

  const overview = await (await api(`/api/organizer/event-feedback?eventId=${event.id}`, "GET", undefined, organizer.token)).json() as { reminderAt: string; reminderSent: { recipients: number } | null };
  assert.equal(overview.reminderAt, "2027-05-15T04:30:00.000Z");
  assert.equal(overview.reminderSent?.recipients, 1);

  const off = await newEvent("reminder-off", { status: "PUBLISHED", feedbackEnabled: false, startDate: isoDay("2027-05-10"), endDate: isoDay("2027-05-11") });
  await prisma.eventRegistration.create({ data: { eventId: off.id, userId: quiet.id, fullName: "Guest", email: quiet.email, status: "CONFIRMED" } });
  await prisma.eventReminderRun.create({ data: { eventId: off.id, kind: FEEDBACK_RUN_KIND, recipients: 1 } });
  await runFeedbackReminderTick(due, 500);
  assert.equal(await prisma.eventReminderRun.count({ where: { eventId: off.id, kind: FEEDBACK_REMINDER_RUN_KIND } }), 0, "feedback switched off: no reminder");
});

test("the organizer replies under a comment; the reply goes when the comment changes", async () => {
  const event = await newEvent("reply");
  const row = await answer(event.id, 5, "Loved it.");
  const silent = await answer(event.id, 3, null);
  assert.equal((await feature(row.id, true)).status, 200);

  assert.equal((await reply(row.id, "Thank you, see you next year!")).status, 200);
  assert.deepEqual((await testimonials(event.id)).map((item) => item.reply), ["Thank you, see you next year!"]);
  assert.equal((await reply(silent.id, "Hi")).status, 400, "only comments get a reply");
  assert.equal((await reply(row.id, "x".repeat(REPLY_MAX + 1))).status, 400);
  assert.equal((await reply(row.id, "Not mine", otherOrganizer.token)).status, 404);

  const overview = await (await api(`/api/organizer/event-feedback?eventId=${event.id}`, "GET", undefined, organizer.token)).json() as { replyMax: number; responses: Array<{ id: string; reply: string | null }> };
  assert.equal(overview.replyMax, REPLY_MAX);
  assert.equal(overview.responses.find((item) => item.id === row.id)?.reply, "Thank you, see you next year!");

  assert.equal((await reply(row.id, "")).status, 200, "an empty reply removes it");
  assert.deepEqual((await testimonials(event.id)).map((item) => item.reply), [null]);

  await reply(row.id, "Thanks!");
  const token = createFeedbackToken(event.id, row.userId);
  // The person changes the words: the comment comes off the page and the reply is dropped.
  await prisma.eventRegistration.create({ data: { eventId: event.id, userId: row.userId, fullName: "Guest", email: `reply-${ts}@example.com`, status: "CONFIRMED" } });
  const changed = await api("/api/public/event-feedback", "POST", { token, rating: 5, comment: "Loved it, but the queue was long." });
  assert.equal(changed.status, 200, await changed.text());
  const after = await prisma.eventFeedback.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(after.reply, null);
  assert.equal(after.featuredAt, null);
});

test("a visitor reports a shown comment; the platform team keeps it or takes it down for good", async () => {
  const event = await newEvent("report");
  const shown = await answer(event.id, 1, "Rubbish, the organizer is a crook.");
  const hidden = await answer(event.id, 4, "Nice event.");
  await feature(shown.id, true);

  assert.equal((await api("/api/event-feedback-reports", "POST", { feedbackId: shown.id, reason: "offensive" })).status, 401, "sign in first");
  assert.equal((await report(hidden.id)).status, 404, "only shown comments can be reported");
  assert.equal((await report(shown.id, "rude")).status, 400);
  assert.equal((await report(shown.id, "offensive", visitorToken, "Calls the organizer names")).status, 201);
  assert.equal((await report(shown.id, "personal")).status, 200, "reporting again updates the report");
  assert.equal(await prisma.eventFeedbackReport.count({ where: { feedbackId: shown.id } }), 1);

  const overview = await (await api(`/api/organizer/event-feedback?eventId=${event.id}`, "GET", undefined, organizer.token)).json() as { responses: Array<Record<string, unknown>> };
  const mine = overview.responses.find((item) => item.id === shown.id)!;
  assert.equal(mine.openReports, 1);
  assert.equal(JSON.stringify(overview).includes("reporter"), false, "the organizer never learns who reported");

  assert.equal((await api("/api/platform/comment-reports", "GET", undefined, organizer.token)).status, 403);
  // Support staff see the queue (the events area is view only for them) but cannot decide.
  const staff = await (await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `followups-staff:${ts}` },
    body: JSON.stringify({ email: `followups-staff-${ts}@example.com`, password: "TestPassword123!", fullName: "Followups Staff", userType: "visitor" }),
  })).json() as { token: string; user: { id: string } };
  userIds.push(staff.user.id);
  await prisma.user.update({ where: { id: staff.user.id }, data: { platformRole: "support" } });
  assert.equal((await api("/api/platform/comment-reports", "GET", undefined, staff.token)).status, 200);
  assert.equal((await api(`/api/platform/comment-reports/${shown.id}/remove`, "POST", {}, staff.token)).status, 403);
  const queue = await (await api("/api/platform/comment-reports", "GET", undefined, adminToken)).json() as { comments: Array<{ id: string; shown: boolean; reports: Array<{ reason: string; reasonLabel: string }> }> };
  const entry = queue.comments.find((item) => item.id === shown.id);
  assert.ok(entry);
  assert.equal(entry.shown, true);
  assert.equal(entry.reports[0].reason, "personal");
  assert.equal(entry.reports[0].reasonLabel, "Shares someone's personal details");

  // Keep: reports close, the comment stays.
  assert.equal((await api(`/api/platform/comment-reports/${shown.id}/keep`, "POST", {}, adminToken)).status, 200);
  assert.equal((await testimonials(event.id)).length, 1);
  assert.equal((await (await api("/api/platform/comment-reports", "GET", undefined, adminToken)).json() as { comments: Array<{ id: string }> }).comments.some((item) => item.id === shown.id), false);

  // A new report reopens it; Take down removes it for good.
  assert.equal((await report(shown.id, "offensive")).status, 201);
  await reply(shown.id, "We are sorry to hear that.");
  assert.equal((await api(`/api/platform/comment-reports/${shown.id}/remove`, "POST", {}, adminToken)).status, 200);
  assert.deepEqual(await testimonials(event.id), []);
  const removed = await prisma.eventFeedback.findUniqueOrThrow({ where: { id: shown.id } });
  assert.ok(removed.removedAt);
  assert.equal(removed.reply, null);
  assert.equal((await feature(shown.id, true)).status, 409, "the organizer can't pick it again");
  assert.equal((await reply(shown.id, "Again")).status, 409);
  assert.equal((await report(shown.id)).status, 404, "nothing left to report");
  const removedOverview = await (await api(`/api/organizer/event-feedback?eventId=${event.id}`, "GET", undefined, organizer.token)).json() as { responses: Array<{ id: string; removed: boolean; featured: boolean; openReports: number }> };
  assert.deepEqual(removedOverview.responses.filter((item) => item.id === shown.id).map(({ removed: r, featured, openReports }) => ({ r, featured, openReports })), [{ r: true, featured: false, openReports: 0 }]);
  assert.equal((await api(`/api/platform/comment-reports/00000000-0000-0000-0000-000000000000/remove`, "POST", {}, adminToken)).status, 404);
});

test("rating order: higher average first, more answers break a tie, unrated last", () => {
  const at = new Date("2027-01-01T00:00:00Z");
  const items = [
    { id: "none", startDate: at, rating: null },
    { id: "four-few", startDate: at, rating: { average: 4, count: 5 } },
    { id: "five", startDate: at, rating: { average: 4.9, count: 6 } },
    { id: "four-many", startDate: at, rating: { average: 4, count: 50 } },
  ];
  assert.deepEqual(sortByRating(items, "upcoming").map((item) => item.id), ["five", "four-many", "four-few", "none"]);
});

test("Top rated and Rated 4+ use a past event's own rating, and an upcoming event's organizer's", async () => {
  const city = `Ratedpur${ts}`;
  const rate = async (eventId: string, ratings: number[]) => { for (const rating of ratings) await answer(eventId, rating, null); };
  const loved = await newEvent("loved", { city, ratingPublic: true });
  const fine = await newEvent("fine", { city, ratingPublic: true }, otherOrganizer);
  const quiet = await newEvent("quiet", { city, ratingPublic: true });
  await rate(loved.id, [5, 5, 5, 4, 5]);
  await rate(fine.id, [3, 3, 4, 3, 2]);
  await rate(quiet.id, [5, 5]);

  type ListBody = { events: Array<{ id: string; rating: { average: number } | null; organizerRating: { average: number } | null }>; total: number };
  const list = async (query: string) => (await (await fetch(`${baseUrl}/api/public/events?city=${city}&${query}`)).json()) as ListBody;

  const past = await list("when=past&sort=rating");
  assert.deepEqual(past.events.map((event) => event.id), [loved.id, fine.id, quiet.id]);
  const pastTop = await list("when=past&rated=4");
  assert.deepEqual(pastTop.events.map((event) => event.id), [loved.id]);
  assert.equal(pastTop.total, 1);

  const soonLoved = await newEvent("soon-loved", { city, status: "PUBLISHED", startDate: day(20), endDate: day(21) });
  const soonFine = await newEvent("soon-fine", { city, status: "PUBLISHED", startDate: day(10), endDate: day(11) }, otherOrganizer);
  const upcoming = await list("sort=rating");
  assert.deepEqual(upcoming.events.map((event) => event.id), [soonLoved.id, soonFine.id], "by the organizer's rating, not the date");
  assert.equal(upcoming.events[0].rating, null);
  assert.ok(upcoming.events[0].organizerRating && upcoming.events[0].organizerRating.average >= 4);
  const upcomingTop = await list("rated=4");
  assert.deepEqual(upcomingTop.events.map((event) => event.id), [soonLoved.id]);
  assert.equal((await fetch(`${baseUrl}/api/public/events?rated=5`)).status, 400);
});
