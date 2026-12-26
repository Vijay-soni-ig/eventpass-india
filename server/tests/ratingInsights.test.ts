import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { feedbackDigestContent, feedbackDigestWindow, runFeedbackDigestTick } from "../src/lib/eventFeedback";
import { renderNotificationTemplate } from "../src/lib/notificationTemplates";
import { isOptionalEmailType } from "../src/lib/emailUnsubscribe";

/**
 * What organizers and visitors get from ratings: the organizer's daily feedback summary and the take-down notice, the
 * rating line on the organizer's own event list, and "Top rated" / "Rated 4+" in the public organizer search.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
let organizer: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let adminToken: string;

const isoDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
const day = (offsetDays: number) => new Date(`${new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  organizer = await bootstrapOrganizer(baseUrl, "insights", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  const signup = await (await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `insights-admin:${ts}` },
    body: JSON.stringify({ email: `insights-admin-${ts}@example.com`, password: "TestPassword123!", fullName: "Insights Admin", userType: "visitor" }),
  })).json() as { token: string; user: { id: string } };
  userIds.push(signup.user.id);
  await prisma.user.update({ where: { id: signup.user.id }, data: { platformRole: "super_admin" } });
  adminToken = signup.token;
});

after(async () => {
  try {
    for (const eventId of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE entity_id = ${eventId})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE entity_id = ${eventId}`;
    }
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventFeedbackReport.deleteMany({ where: { feedback: { eventId: { in: eventIds } } } });
    await prisma.eventFeedback.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventReminderRun.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("ratingInsights cleanup failed", error);
  } finally {
    await stop();
  }
});

function api(path: string, method = "GET", body?: unknown, token?: string) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), "X-Test-Rate-Limit-Key": `insights:${Math.random()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function newEvent(label: string, extra: Record<string, unknown> = {}, owner = organizer) {
  const event = await prisma.event.create({
    data: {
      organizerId: owner.organizerId, ownerId: owner.userId, eventType: "CONFERENCE", title: `Insights ${label} ${ts}`, status: "COMPLETED", visibility: "public",
      startDate: day(-10), endDate: day(-9), timezone: "Asia/Kolkata", city: "Pune",
      ...extra,
    },
  });
  eventIds.push(event.id);
  return event;
}

async function answer(eventId: string, rating: number, comment: string | null = null, createdAt?: Date) {
  const user = await prisma.user.create({ data: { email: `insights-${userIds.length}-${ts}@example.com`, passwordHash: "x", fullName: "Asha Kulkarni" } });
  userIds.push(user.id);
  return prisma.eventFeedback.create({ data: { eventId, userId: user.id, rating, comment, ...(createdAt ? { createdAt } : {}) } });
}

const intents = (eventId: string, type: string) => prisma.$queryRaw<Array<{ idempotency_key: string; payload: Record<string, unknown> }>>`
  SELECT idempotency_key, payload FROM notification_intents WHERE entity_id = ${eventId} AND event_type = ${type}`;

test("the summary covers yesterday where the event is, from 9 am there", () => {
  assert.equal(feedbackDigestWindow(new Date("2027-04-11T03:29:00Z"), "Asia/Kolkata"), null, "08:59 in India: not yet");
  const window = feedbackDigestWindow(new Date("2027-04-11T03:30:00Z"), "Asia/Kolkata");
  assert.deepEqual(window && { day: window.day, from: window.from.toISOString(), to: window.to.toISOString() }, {
    day: "2027-04-10", from: "2027-04-09T18:30:00.000Z", to: "2027-04-10T18:30:00.000Z",
  });
  assert.equal(feedbackDigestWindow(new Date("2027-04-11T07:59:00Z"), "Europe/London")?.day, undefined, "08:59 in London (BST): not yet");
  assert.equal(feedbackDigestWindow(new Date("2027-04-11T08:00:00Z"), "Europe/London")?.day, "2027-04-10");

  assert.deepEqual(feedbackDigestContent("Expo", 3, 4.333, 2), {
    title: "3 new answers for Expo",
    message: "People who went to Expo answered how it was yesterday: 4.3 out of 5 on average. 2 have a comment.",
  });
  assert.equal(feedbackDigestContent("Expo", 1, 5, 0).title, "1 new answer for Expo");
  assert.equal(isOptionalEmailType("EVENT_FEEDBACK_DIGEST"), true, "the summary email can be unsubscribed from");
  assert.equal(isOptionalEmailType("EVENT_FEEDBACK_REMOVED"), false, "a take-down notice is not optional");
  const rendered = renderNotificationTemplate({ eventType: "EVENT_FEEDBACK_DIGEST", entityId: "e1", payload: { title: "T", message: "M", actionUrl: "/organizer/events/e1/feedback" } });
  assert.deepEqual(rendered?.template.channels, ["IN_APP", "EMAIL"]);
  assert.equal(rendered?.content.actionUrl, "/organizer/events/e1/feedback");
});

test("one summary a day with yesterday's new answers only; quiet days send nothing", async () => {
  // A fixed morning (10:30 in India) so the test never depends on when it runs.
  const now = new Date("2031-01-15T05:00:00Z");
  const window = feedbackDigestWindow(now, "Asia/Kolkata")!;
  const event = await newEvent("digest");
  const quiet = await newEvent("quiet");
  const inside = new Date(window.from.getTime() + 60 * 60_000);
  await answer(event.id, 5, "Great", inside);
  await answer(event.id, 4, null, inside);
  await answer(event.id, 2, "Late", new Date(window.to.getTime() + 60_000)); // today: tomorrow's summary
  await answer(quiet.id, 5, null, new Date(window.to.getTime() + 60_000));

  await runFeedbackDigestTick(now, 5000);
  const sent = await intents(event.id, "EVENT_FEEDBACK_DIGEST");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.answers, 2);
  assert.equal(sent[0].payload.average, 4.5);
  assert.equal(sent[0].payload.comments, 1);
  assert.equal(sent[0].payload.organizerId, organizer.organizerId);
  assert.equal(sent[0].payload.actionUrl, `/organizer/events/${event.id}/feedback`);
  assert.equal((await intents(quiet.id, "EVENT_FEEDBACK_DIGEST")).length, 0, "no new answer yesterday");

  await runFeedbackDigestTick(new Date(now.getTime() + 60_000), 5000);
  assert.equal((await intents(event.id, "EVENT_FEEDBACK_DIGEST")).length, 1, "never twice the same day");
});

test("a take-down tells the organizer team", async () => {
  const event = await newEvent("removed");
  const row = await answer(event.id, 1, "Rubbish");
  await prisma.eventFeedback.update({ where: { id: row.id }, data: { featuredAt: new Date() } });
  await prisma.eventFeedbackReport.create({ data: { feedbackId: row.id, reporterId: userIds[userIds.length - 1], reason: "offensive" } });
  assert.equal((await api(`/api/platform/comment-reports/${row.id}/remove`, "POST", {}, adminToken)).status, 200);
  const sent = await intents(event.id, "EVENT_FEEDBACK_REMOVED");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].idempotency_key, `event-feedback-removed:${row.id}`);
  assert.match(String(sent[0].payload.title), /was taken down/);
  assert.equal(sent[0].payload.organizerId, organizer.organizerId);

  const other = await answer(event.id, 3, "Fine");
  await prisma.eventFeedback.update({ where: { id: other.id }, data: { featuredAt: new Date() } });
  await prisma.eventFeedbackReport.create({ data: { feedbackId: other.id, reporterId: userIds[userIds.length - 1], reason: "spam" } });
  assert.equal((await api(`/api/platform/comment-reports/${other.id}/keep`, "POST", {}, adminToken)).status, 200);
  assert.equal((await intents(event.id, "EVENT_FEEDBACK_REMOVED")).length, 1, "keeping a comment tells nobody");
});

test("the organizer's event list shows each event's answers, average and waiting reports", async () => {
  const rated = await newEvent("list-rated", { title: `Insights listing ${ts} rated` });
  const fresh = await newEvent("list-fresh", { title: `Insights listing ${ts} fresh`, status: "DRAFT" });
  await answer(rated.id, 2);
  await answer(rated.id, 3);
  const flagged = await answer(rated.id, 1, "Bad");
  await prisma.eventFeedbackReport.create({ data: { feedbackId: flagged.id, reporterId: userIds[userIds.length - 1], reason: "offensive" } });

  const body = await (await api(`/api/events?search=${encodeURIComponent(`Insights listing ${ts}`)}&limit=50`, "GET", undefined, organizer.token)).json() as { events: Array<{ id: string; feedback: { count: number; average: number | null; openReports: number } | null }> };
  assert.deepEqual(body.events.find((event) => event.id === rated.id)?.feedback, { count: 3, average: 2, openReports: 1 });
  assert.equal(body.events.find((event) => event.id === fresh.id)?.feedback, null);
});

test("organizer search: rating on every card, Top rated order and Rated 4+", async () => {
  const tag = `Ratedorg${ts}`;
  const setUp = async (label: string, ratings: number[]) => {
    const owner = await bootstrapOrganizer(baseUrl, `insights-${label}`, ts);
    organizerIds.push(owner.organizerId);
    userIds.push(owner.userId);
    await prisma.organizer.update({ where: { id: owner.organizerId }, data: { name: `${tag} ${label}`, slug: `${tag.toLowerCase()}-${label}`, publicProfileEnabled: true } });
    if (ratings.length) {
      const event = await newEvent(`org-${label}`, { ratingPublic: true }, owner);
      for (const rating of ratings) await answer(event.id, rating);
    }
    return owner.organizerId;
  };
  const loved = await setUp("loved", [5, 5, 4, 5, 5]);
  const okay = await setUp("okay", [3, 4, 3, 3, 4]);
  const unrated = await setUp("unrated", []);

  type Body = { items: Array<{ id: string; rating: { average: number; count: number; events: number } | null }>; total: number };
  const search = async (extra: string) => (await (await fetch(`${baseUrl}/api/public/discover?type=organizers&q=${tag}${extra}`)).json()) as Body;

  const top = await search("&sort=rating");
  assert.deepEqual(top.items.map((item) => item.id), [loved, okay, unrated]);
  assert.deepEqual(top.items[0].rating, { average: 4.8, count: 5, events: 1 });
  assert.equal(top.items[2].rating, null);

  const fourPlus = await search("&rated=4");
  assert.deepEqual(fourPlus.items.map((item) => item.id), [loved]);
  assert.equal(fourPlus.total, 1);
  assert.equal((await fetch(`${baseUrl}/api/public/discover?type=organizers&rated=3`)).status, 400);
});

test("a one-day event's summary waits for 9 am the next day", async () => {
  // The window never includes today's answers, so an answer given at 08:00 shows up in tomorrow's summary.
  const window = feedbackDigestWindow(new Date("2027-04-12T04:00:00Z"), "Asia/Kolkata")!;
  assert.ok(isoDay("2027-04-11") >= window.from && isoDay("2027-04-11") < window.to);
});
