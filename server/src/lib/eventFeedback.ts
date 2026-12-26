import crypto from "node:crypto";
import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { zonedWallTimeToUtc } from "./eventReminders";
import { PUBLIC_EVENT_STATUSES } from "./eventLifecycle";

/**
 * Post-event feedback. The morning after an event ends, everyone who went (a ticket that was scanned at the door,
 * or a confirmed registration) gets one message asking for a 1-5 rating and an optional comment. The link in it
 * carries a signed token naming the event and the person, so they can answer without signing in; answering again
 * replaces their earlier answer.
 *
 * The notification worker calls runFeedbackRequestTick. event_reminder_runs (kind FEEDBACK) records that an event's
 * request went out, so ticking often never sends twice, and each person's notification has its own idempotency key.
 * Organizers can switch it off per event (Event.feedbackEnabled). A request more than two days late is skipped.
 */

export const FEEDBACK_EVENT_TYPE = "EVENT_FEEDBACK_REQUEST";
export const FEEDBACK_RUN_KIND = "FEEDBACK";
/** The one follow-up, to people who have not answered yet. */
export const FEEDBACK_REMINDER_RUN_KIND = "FEEDBACK_REMINDER";
/** How long after the first request the follow-up goes out. */
export const FEEDBACK_REMINDER_AFTER_DAYS = 3;
const FEEDBACK_AT = "10:00";
const DEFAULT_TIMEZONE = "Asia/Kolkata";
const STALE_AFTER_MS = 2 * 24 * 60 * 60_000;
/** How long a feedback link keeps working after the event ends. */
const LINK_VALID_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

export interface FeedbackEventTiming {
  startDate: Date;
  endDate: Date | null;
  timezone: string | null;
}

function lastDay(event: FeedbackEventTiming): string {
  return (event.endDate ?? event.startDate).toISOString().slice(0, 10);
}

/** 10:00 on the day after the event's last day, in the event's own timezone. */
export function feedbackDueAt(event: FeedbackEventTiming): Date {
  const next = new Date(Date.parse(`${lastDay(event)}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
  return zonedWallTimeToUtc(next, FEEDBACK_AT, event.timezone ?? DEFAULT_TIMEZONE);
}

export function isFeedbackDue(event: FeedbackEventTiming, now: Date): boolean {
  const due = feedbackDueAt(event).getTime();
  return now.getTime() >= due && now.getTime() - due <= STALE_AFTER_MS;
}

/** When the follow-up goes out: three days after the first request, at the same time of day. */
export function feedbackReminderDueAt(event: FeedbackEventTiming): Date {
  return new Date(feedbackDueAt(event).getTime() + FEEDBACK_REMINDER_AFTER_DAYS * DAY_MS);
}

export function isFeedbackReminderDue(event: FeedbackEventTiming, now: Date): boolean {
  const due = feedbackReminderDueAt(event).getTime();
  return now.getTime() >= due && now.getTime() - due <= STALE_AFTER_MS;
}

/** Until when a feedback link for this event works. */
export function feedbackOpenUntil(event: FeedbackEventTiming): Date {
  return new Date(feedbackDueAt(event).getTime() + LINK_VALID_DAYS * DAY_MS);
}

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is required to sign feedback links");
  return `event-feedback:${value}`;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function createFeedbackToken(eventId: string, userId: string): string {
  const payload = Buffer.from(JSON.stringify({ e: eventId, u: userId })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readFeedbackToken(token: string): { eventId: string; userId: string } | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const a = Buffer.from(signature);
  const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { e?: unknown; u?: unknown };
    if (typeof parsed.e !== "string" || typeof parsed.u !== "string") return null;
    return { eventId: parsed.e, userId: parsed.u };
  } catch {
    return null;
  }
}

/** Did this person go to the event: a ticket scanned at the door, or a confirmed registration. */
export async function attendedEvent(eventId: string, userId: string): Promise<boolean> {
  const [ticket, registration] = await Promise.all([
    prisma.eventTicket.findFirst({ where: { eventId, userId, status: "USED" }, select: { id: true } }),
    prisma.eventRegistration.findFirst({ where: { eventId, userId, status: "CONFIRMED" }, select: { id: true } }),
  ]);
  return Boolean(ticket || registration);
}

/** Everyone to ask: holders of a ticket scanned at the door, and people with a confirmed registration. */
export async function listFeedbackRecipients(eventId: string): Promise<string[]> {
  const [tickets, registrations] = await Promise.all([
    prisma.eventTicket.findMany({ where: { eventId, status: "USED" }, select: { userId: true }, distinct: ["userId"] }),
    prisma.eventRegistration.findMany({ where: { eventId, status: "CONFIRMED", userId: { not: null } }, select: { userId: true }, distinct: ["userId"] }),
  ]);
  const ids = new Set<string>();
  for (const row of tickets) ids.add(row.userId);
  for (const row of registrations) if (row.userId) ids.add(row.userId);
  return [...ids];
}

async function sendFeedbackRequests(event: { id: string; title: string }): Promise<number> {
  const claimed = await prisma.eventReminderRun.createMany({ data: [{ eventId: event.id, kind: FEEDBACK_RUN_KIND }], skipDuplicates: true });
  if (claimed.count === 0) return 0;
  try {
    const recipients = await listFeedbackRecipients(event.id);
    for (const userId of recipients) {
      await enqueueNotificationIntent({
        eventKey: `event-feedback:${event.id}`,
        idempotencyKey: `event-feedback:${event.id}:${userId}`,
        eventType: FEEDBACK_EVENT_TYPE,
        entityType: "Event",
        entityId: event.id,
        payload: {
          userId,
          eventId: event.id,
          eventTitle: event.title,
          title: `How was ${event.title}?`,
          message: `Thanks for coming to ${event.title}. Tell the organizer how it went: it takes a few seconds.`,
          actionUrl: `/feedback/${createFeedbackToken(event.id, userId)}`,
        },
      });
    }
    await prisma.eventReminderRun.update({ where: { eventId_kind: { eventId: event.id, kind: FEEDBACK_RUN_KIND } }, data: { recipients: recipients.length } });
    return recipients.length;
  } catch (error) {
    // Release the claim so the next tick retries; the per-person keys stop anyone getting it twice.
    await prisma.eventReminderRun.deleteMany({ where: { eventId: event.id, kind: FEEDBACK_RUN_KIND } });
    throw error;
  }
}

/** Sends every feedback request that has come due. Returns how many events' requests went out in this call. */
export async function runFeedbackRequestTick(now: Date = new Date(), limit = 50): Promise<number> {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  // Events whose last day was in the last few days. Ended events stay PUBLISHED; cancelled ones are not asked.
  const window = { gte: new Date(today - 4 * DAY_MS), lte: new Date(today) };
  const events = await prisma.event.findMany({
    where: {
      status: "PUBLISHED",
      archivedAt: null,
      feedbackEnabled: true,
      OR: [{ endDate: window }, { endDate: null, startDate: window }],
      reminderRuns: { none: { kind: FEEDBACK_RUN_KIND } },
    },
    orderBy: { startDate: "asc" },
    take: limit,
    select: { id: true, title: true, startDate: true, endDate: true, timezone: true },
  });

  let sent = 0;
  for (const row of events) {
    if (!row.startDate) continue;
    const timing = { startDate: row.startDate, endDate: row.endDate, timezone: row.timezone };
    if (!isFeedbackDue(timing, now)) continue;
    try {
      if ((await sendFeedbackRequests(row)) > 0) sent += 1;
    } catch (error) {
      console.error(JSON.stringify({ event: "event_feedback_request_failed", eventId: row.id, message: error instanceof Error ? error.message : "Unknown error" }));
    }
  }
  return sent;
}

/** Everyone the first request went to who has not answered yet. */
export async function listFeedbackReminderRecipients(eventId: string): Promise<string[]> {
  const [recipients, answered] = await Promise.all([
    listFeedbackRecipients(eventId),
    prisma.eventFeedback.findMany({ where: { eventId }, select: { userId: true } }),
  ]);
  const done = new Set(answered.map((row) => row.userId));
  return recipients.filter((userId) => !done.has(userId));
}

async function sendFeedbackReminders(event: { id: string; title: string }): Promise<number> {
  const claimed = await prisma.eventReminderRun.createMany({ data: [{ eventId: event.id, kind: FEEDBACK_REMINDER_RUN_KIND }], skipDuplicates: true });
  if (claimed.count === 0) return 0;
  try {
    const recipients = await listFeedbackReminderRecipients(event.id);
    for (const userId of recipients) {
      // Same notification type as the first request, so switching feedback requests off (or unsubscribing) covers both.
      await enqueueNotificationIntent({
        eventKey: `event-feedback-reminder:${event.id}`,
        idempotencyKey: `event-feedback-reminder:${event.id}:${userId}`,
        eventType: FEEDBACK_EVENT_TYPE,
        entityType: "Event",
        entityId: event.id,
        payload: {
          userId,
          eventId: event.id,
          eventTitle: event.title,
          title: `Still a moment to rate ${event.title}?`,
          message: `The organizer of ${event.title} would like to know how it went. One tap on the stars is enough.`,
          actionUrl: `/feedback/${createFeedbackToken(event.id, userId)}`,
        },
      });
    }
    await prisma.eventReminderRun.update({ where: { eventId_kind: { eventId: event.id, kind: FEEDBACK_REMINDER_RUN_KIND } }, data: { recipients: recipients.length } });
    return recipients.length;
  } catch (error) {
    await prisma.eventReminderRun.deleteMany({ where: { eventId: event.id, kind: FEEDBACK_REMINDER_RUN_KIND } });
    throw error;
  }
}

/**
 * Sends the one follow-up for events whose first request went out three days ago, to people who have not answered.
 * Only events whose first request was actually sent, and still collecting feedback, get one. Returns how many events'
 * follow-ups went out.
 */
export async function runFeedbackReminderTick(now: Date = new Date(), limit = 50): Promise<number> {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const window = { gte: new Date(today - (FEEDBACK_REMINDER_AFTER_DAYS + 4) * DAY_MS), lte: new Date(today) };
  const events = await prisma.event.findMany({
    where: {
      status: "PUBLISHED",
      archivedAt: null,
      feedbackEnabled: true,
      OR: [{ endDate: window }, { endDate: null, startDate: window }],
      AND: [
        { reminderRuns: { some: { kind: FEEDBACK_RUN_KIND } } },
        { reminderRuns: { none: { kind: FEEDBACK_REMINDER_RUN_KIND } } },
      ],
    },
    orderBy: { startDate: "asc" },
    take: limit,
    select: { id: true, title: true, startDate: true, endDate: true, timezone: true },
  });

  let sent = 0;
  for (const row of events) {
    if (!row.startDate) continue;
    if (!isFeedbackReminderDue({ startDate: row.startDate, endDate: row.endDate, timezone: row.timezone }, now)) continue;
    try {
      if ((await sendFeedbackReminders(row)) > 0) sent += 1;
    } catch (error) {
      console.error(JSON.stringify({ event: "event_feedback_reminder_failed", eventId: row.id, message: error instanceof Error ? error.message : "Unknown error" }));
    }
  }
  return sent;
}

export const FEEDBACK_DIGEST_EVENT_TYPE = "EVENT_FEEDBACK_DIGEST";
export const FEEDBACK_REMOVED_EVENT_TYPE = "EVENT_FEEDBACK_REMOVED";
/** When the organizer's daily summary goes out, in the event's own time zone. */
const DIGEST_AT = "09:00";

/** Today's date (yyyy-mm-dd) where the event happens. */
export function localDate(now: Date, timezone: string | null): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone ?? DEFAULT_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }
}

/**
 * The window the summary sent on `now`'s local day covers: the whole local day before. Null before 09:00 local, when
 * today's summary is not due yet.
 */
export function feedbackDigestWindow(now: Date, timezone: string | null): { day: string; from: Date; to: Date } | null {
  const zone = timezone ?? DEFAULT_TIMEZONE;
  const today = localDate(now, zone);
  if (now < zonedWallTimeToUtc(today, DIGEST_AT, zone)) return null;
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  return { day: yesterday, from: zonedWallTimeToUtc(yesterday, "00:00", zone), to: zonedWallTimeToUtc(today, "00:00", zone) };
}

/** "3 new answers for Pune Design Meetup", with the average and how many left a comment. */
export function feedbackDigestContent(eventTitle: string, count: number, average: number, comments: number) {
  const answers = `${count} new ${count === 1 ? "answer" : "answers"}`;
  const commentText = comments === 0 ? "" : comments === 1 ? " 1 has a comment." : ` ${comments} have a comment.`;
  return {
    title: `${answers} for ${eventTitle}`,
    message: `People who went to ${eventTitle} answered how it was yesterday: ${average.toFixed(1)} out of 5 on average.${commentText}`,
  };
}

/**
 * The organizer's daily summary of new feedback: at 09:00 in each event's time zone, one notice per event covering
 * answers first given the day before (changed answers are not counted again). Days without a new answer send nothing.
 * event_reminder_runs (kind FEEDBACK_DIGEST:<day>) keeps it to once a day. Returns how many summaries went out.
 */
export async function runFeedbackDigestTick(now: Date = new Date(), limit = 200): Promise<number> {
  const recent = await prisma.eventFeedback.groupBy({
    by: ["eventId"],
    where: { createdAt: { gte: new Date(now.getTime() - 3 * DAY_MS), lte: now } },
    take: limit,
    orderBy: { eventId: "asc" },
  });
  if (recent.length === 0) return 0;
  const events = await prisma.event.findMany({
    where: { id: { in: recent.map((row) => row.eventId) }, archivedAt: null },
    select: { id: true, title: true, timezone: true, organizerId: true },
  });

  let sent = 0;
  for (const event of events) {
    const window = feedbackDigestWindow(now, event.timezone);
    if (!window) continue;
    const kind = `FEEDBACK_DIGEST:${window.day}`;
    try {
      const answers = await prisma.eventFeedback.findMany({
        where: { eventId: event.id, createdAt: { gte: window.from, lt: window.to } },
        select: { rating: true, comment: true },
      });
      if (answers.length === 0) continue;
      const claimed = await prisma.eventReminderRun.createMany({ data: [{ eventId: event.id, kind, recipients: answers.length }], skipDuplicates: true });
      if (claimed.count === 0) continue;
      const average = answers.reduce((sum, row) => sum + row.rating, 0) / answers.length;
      const comments = answers.filter((row) => row.comment?.trim()).length;
      await enqueueNotificationIntent({
        eventKey: `event-feedback-digest:${event.id}:${window.day}`,
        idempotencyKey: `event-feedback-digest:${event.id}:${window.day}`,
        eventType: FEEDBACK_DIGEST_EVENT_TYPE,
        entityType: "Event",
        entityId: event.id,
        payload: {
          organizerId: event.organizerId,
          eventId: event.id,
          eventTitle: event.title,
          answers: answers.length,
          average: Math.round(average * 10) / 10,
          comments,
          ...feedbackDigestContent(event.title, answers.length, average, comments),
          actionUrl: `/organizer/events/${event.id}/feedback`,
        },
      });
      sent += 1;
    } catch (error) {
      await prisma.eventReminderRun.deleteMany({ where: { eventId: event.id, kind } }).catch(() => undefined);
      console.error(JSON.stringify({ event: "event_feedback_digest_failed", eventId: event.id, message: error instanceof Error ? error.message : "Unknown error" }));
    }
  }
  return sent;
}

/** Tells the organizer team that the platform team took down a comment shown on their event page. */
export async function notifyFeedbackRemoved(feedbackId: string) {
  const row = await prisma.eventFeedback.findUnique({ where: { id: feedbackId }, select: { eventId: true, event: { select: { title: true, organizerId: true } } } });
  if (!row) return;
  await enqueueNotificationIntent({
    eventKey: `event-feedback-removed:${feedbackId}`,
    idempotencyKey: `event-feedback-removed:${feedbackId}`,
    eventType: FEEDBACK_REMOVED_EVENT_TYPE,
    entityType: "Event",
    entityId: row.eventId,
    payload: {
      organizerId: row.event.organizerId,
      eventId: row.eventId,
      eventTitle: row.event.title,
      title: `A comment on ${row.event.title} was taken down`,
      message: `Our team took down a comment shown under "What people said" on ${row.event.title} after a report. It is off the event page and can't be shown again.`,
      actionUrl: `/organizer/events/${row.eventId}/feedback`,
    },
  });
}

export type FeedbackSummary = {
  count: number;
  average: number | null;
  /** How many answers gave 1, 2, 3, 4 and 5 stars. */
  distribution: [number, number, number, number, number];
};

export function summarizeRatings(ratings: number[]): FeedbackSummary {
  const distribution: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const rating of ratings) if (rating >= 1 && rating <= 5) distribution[rating - 1] += 1;
  const count = distribution.reduce((sum, n) => sum + n, 0);
  const total = distribution.reduce((sum, n, i) => sum + n * (i + 1), 0);
  return { count, average: count === 0 ? null : Math.round((total / count) * 10) / 10, distribution };
}

/** Fewer answers than this and the average says little, so it stays private. */
export const PUBLIC_RATING_MIN = 5;

export type PublicRating = { average: number; count: number };

/**
 * The public average rating of each event whose organizer chose to show it, once enough people answered.
 * Events missing from the map show no rating.
 */
export async function publicRatings(eventIds: string[]): Promise<Map<string, PublicRating>> {
  if (eventIds.length === 0) return new Map();
  const groups = await prisma.eventFeedback.groupBy({
    by: ["eventId"],
    where: { eventId: { in: eventIds }, event: { ratingPublic: true } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  return new Map(groups
    .filter((group) => group._count._all >= PUBLIC_RATING_MIN && group._avg.rating !== null)
    .map((group) => [group.eventId, { average: Math.round((group._avg.rating as number) * 10) / 10, count: group._count._all }]));
}

export type OrganizerPublicRating = PublicRating & { events: number };

/**
 * An organizer's rating across their public events: only events that show a public rating themselves (switched on,
 * at least PUBLIC_RATING_MIN answers) count, weighted by answers. Null when none qualifies.
 */
export async function organizerPublicRating(organizerId: string): Promise<OrganizerPublicRating | null> {
  const groups = await prisma.eventFeedback.groupBy({
    by: ["eventId"],
    where: { event: { organizerId, ratingPublic: true, visibility: "public", archivedAt: null, status: { in: [...PUBLIC_EVENT_STATUSES] } } },
    _sum: { rating: true },
    _count: { _all: true },
  });
  const shown = groups.filter((group) => group._count._all >= PUBLIC_RATING_MIN);
  if (shown.length === 0) return null;
  const count = shown.reduce((sum, group) => sum + group._count._all, 0);
  const total = shown.reduce((sum, group) => sum + (group._sum.rating ?? 0), 0);
  return { average: Math.round((total / count) * 10) / 10, count, events: shown.length };
}

/**
 * organizerPublicRating for many organizers at once (the events list "Top rated" order and "Rated 4+" filter for
 * upcoming events, which have no answers of their own yet). Organizers missing from the map have no public rating.
 */
export async function organizerPublicRatings(organizerIds: string[]): Promise<Map<string, OrganizerPublicRating>> {
  if (organizerIds.length === 0) return new Map();
  const groups = await prisma.eventFeedback.groupBy({
    by: ["eventId"],
    where: { event: { organizerId: { in: organizerIds }, ratingPublic: true, visibility: "public", archivedAt: null, status: { in: [...PUBLIC_EVENT_STATUSES] } } },
    _sum: { rating: true },
    _count: { _all: true },
  });
  const shown = groups.filter((group) => group._count._all >= PUBLIC_RATING_MIN);
  if (shown.length === 0) return new Map();
  const owners = await prisma.event.findMany({ where: { id: { in: shown.map((group) => group.eventId) } }, select: { id: true, organizerId: true } });
  const ownerByEvent = new Map(owners.map((row) => [row.id, row.organizerId]));
  const totals = new Map<string, { count: number; total: number; events: number }>();
  for (const group of shown) {
    const organizerId = ownerByEvent.get(group.eventId);
    if (!organizerId) continue;
    const entry = totals.get(organizerId) ?? { count: 0, total: 0, events: 0 };
    entry.count += group._count._all;
    entry.total += group._sum.rating ?? 0;
    entry.events += 1;
    totals.set(organizerId, entry);
  }
  return new Map([...totals].map(([organizerId, entry]) => [organizerId, { average: Math.round((entry.total / entry.count) * 10) / 10, count: entry.count, events: entry.events }]));
}

export type OrganizerFeedbackSummary = { count: number; average: number | null; openReports: number };

/**
 * For the organizer's own event list: how many answered, the private average (whether or not it is public), and how many
 * comment reports wait for the platform team. Events with neither answers nor reports are missing from the map.
 */
export async function organizerFeedbackSummaries(eventIds: string[]): Promise<Map<string, OrganizerFeedbackSummary>> {
  if (eventIds.length === 0) return new Map();
  const [groups, reports] = await Promise.all([
    prisma.eventFeedback.groupBy({ by: ["eventId"], where: { eventId: { in: eventIds } }, _avg: { rating: true }, _count: { _all: true } }),
    prisma.eventFeedbackReport.findMany({ where: { resolvedAt: null, feedback: { eventId: { in: eventIds } } }, select: { feedback: { select: { eventId: true } } } }),
  ]);
  const result = new Map<string, OrganizerFeedbackSummary>();
  for (const group of groups) {
    result.set(group.eventId, { count: group._count._all, average: group._avg.rating === null ? null : Math.round(group._avg.rating * 10) / 10, openReports: 0 });
  }
  for (const report of reports) {
    const entry = result.get(report.feedback.eventId) ?? { count: 0, average: null, openReports: 0 };
    entry.openReports += 1;
    result.set(report.feedback.eventId, entry);
  }
  return result;
}

/** At most this many comments show under "What people said" on an event page. */
export const FEATURED_MAX = 6;

/**
 * Saves a person's answer for an event (one per person, replaced on change). A comment the organizer picked for the
 * event page is un-picked when its text changes, and the organizer's reply to it is dropped, so nothing goes public that
 * the organizer didn't read and no reply answers words that are gone.
 */
export async function saveFeedbackAnswer(eventId: string, userId: string, rating: number, comment: string | null) {
  const existing = await prisma.eventFeedback.findUnique({ where: { eventId_userId: { eventId, userId } }, select: { comment: true } });
  return prisma.eventFeedback.upsert({
    where: { eventId_userId: { eventId, userId } },
    create: { eventId, userId, rating, comment },
    update: { rating, comment, ...(existing && existing.comment !== comment ? { featuredAt: null, reply: null, repliedAt: null } : {}) },
    select: { rating: true, comment: true, updatedAt: true },
  });
}

/** "Asha K." from "Asha Kulkarni": what the event page shows next to a picked comment. Null without a name. */
export function publicFirstName(fullName: string | null | undefined): string | null {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

export type PublicTestimonial = { id: string; rating: number; comment: string; name: string | null; reply: string | null };

/** The comments the organizer picked for the event page, in the order they were picked, with the organizer's reply. */
export async function publicTestimonials(eventId: string): Promise<PublicTestimonial[]> {
  const rows = await prisma.eventFeedback.findMany({
    where: { eventId, featuredAt: { not: null }, comment: { not: null }, removedAt: null },
    orderBy: { featuredAt: "asc" },
    take: FEATURED_MAX,
    select: { id: true, rating: true, comment: true, reply: true, user: { select: { fullName: true } } },
  });
  return rows.filter((row) => row.comment?.trim()).map((row) => ({
    id: row.id,
    rating: row.rating,
    comment: row.comment as string,
    name: publicFirstName(row.user.fullName),
    reply: row.reply?.trim() ? row.reply : null,
  }));
}

/** How long an organizer's public reply can be. */
export const REPLY_MAX = 500;

/** Why a visitor can report a shown comment. */
export const COMMENT_REPORT_REASONS = {
  offensive: "Offensive, hateful or abusive",
  personal: "Shares someone's personal details",
  spam: "Spam or advertising",
  fake: "Looks fake or not from someone who went",
  other: "Something else",
} as const;
export type CommentReportReason = keyof typeof COMMENT_REPORT_REASONS;

export const FEEDBACK_REPLY_EVENT_TYPE = "EVENT_FEEDBACK_REPLY";

/**
 * Tell the person who wrote a comment that the organizer replied. Sent once per reply: editing the reply does not
 * send it again, and a new reply after the comment changed (which clears the old one) does.
 */
export async function notifyFeedbackReply(feedbackId: string) {
  const row = await prisma.eventFeedback.findUnique({
    where: { id: feedbackId },
    select: {
      userId: true, eventId: true, reply: true, repliedAt: true, featuredAt: true, removedAt: true,
      event: { select: { title: true, organizer: { select: { name: true } } } },
    },
  });
  if (!row?.reply || !row.repliedAt) return;
  const shown = row.featuredAt !== null && row.removedAt === null;
  const organizer = row.event.organizer.name;
  await enqueueNotificationIntent({
    eventKey: `event-feedback-reply:${feedbackId}:${row.repliedAt.getTime()}`,
    idempotencyKey: `event-feedback-reply:${feedbackId}:${row.repliedAt.getTime()}`,
    eventType: FEEDBACK_REPLY_EVENT_TYPE,
    entityType: "Event",
    entityId: row.eventId,
    payload: {
      userId: row.userId,
      eventId: row.eventId,
      eventTitle: row.event.title,
      title: `${organizer} replied to your comment`,
      message: `${organizer} replied to what you said about ${row.event.title}: "${row.reply}"`,
      actionUrl: shown ? `/event/${row.eventId}#reviews` : `/event/${row.eventId}`,
    },
  });
}

/** Days with answers kept in the trend; older days are in the CSV. */
export const TREND_DAYS_MAX = 60;

export type FeedbackTrendPoint = { count: number; average: number };
export type FeedbackTrend = {
  /** Answers by the day they came in (the event's own time zone), oldest first. */
  overTime: Array<FeedbackTrendPoint & { day: string }>;
  /** Answers by the ticket types the person held for this event. Someone with two types counts in both. */
  byTicketType: Array<FeedbackTrendPoint & { id: string; name: string }>;
  /** Answers from people with no ticket for this event (for example exhibitor staff). */
  noTicket: number;
  /** Every date of the series this event belongs to, oldest first; empty when it is not part of a series. */
  seriesDates: Array<{ eventId: string; title: string; startDate: Date | null; count: number; average: number | null; current: boolean }>;
};

const roundAverage = (sum: number, count: number) => Math.round((sum / count) * 10) / 10;

/** How the rating changed: by day, by ticket type and across the dates of a repeating event. */
export async function feedbackTrend(eventId: string, timezone: string | null): Promise<FeedbackTrend> {
  const answers = await prisma.eventFeedback.findMany({ where: { eventId }, select: { userId: true, rating: true, createdAt: true } });

  const days = new Map<string, { sum: number; count: number }>();
  for (const answer of answers) {
    const day = localDate(answer.createdAt, timezone);
    const bucket = days.get(day) ?? { sum: 0, count: 0 };
    bucket.sum += answer.rating;
    bucket.count += 1;
    days.set(day, bucket);
  }
  const overTime = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-TREND_DAYS_MAX)
    .map(([day, { sum, count }]) => ({ day, count, average: roundAverage(sum, count) }));

  const ratingByUser = new Map(answers.map((answer) => [answer.userId, answer.rating]));
  const tickets = answers.length
    ? await prisma.eventTicket.findMany({
      where: { eventId, userId: { in: [...ratingByUser.keys()] }, status: { in: ["ACTIVE", "USED"] } },
      select: { userId: true, eventTicketType: { select: { id: true, name: true } } },
    })
    : [];
  const typesByUser = new Map<string, Map<string, string>>();
  for (const ticket of tickets) {
    const types = typesByUser.get(ticket.userId) ?? new Map<string, string>();
    types.set(ticket.eventTicketType.id, ticket.eventTicketType.name);
    typesByUser.set(ticket.userId, types);
  }
  const typeTotals = new Map<string, { name: string; sum: number; count: number }>();
  let noTicket = 0;
  for (const [userId, rating] of ratingByUser) {
    const types = typesByUser.get(userId);
    if (!types) { noTicket += 1; continue; }
    for (const [id, name] of types) {
      const total = typeTotals.get(id) ?? { name, sum: 0, count: 0 };
      total.sum += rating;
      total.count += 1;
      typeTotals.set(id, total);
    }
  }
  const byTicketType = [...typeTotals.entries()]
    .map(([id, { name, sum, count }]) => ({ id, name, count, average: roundAverage(sum, count) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const membership = await prisma.eventSeriesEvent.findUnique({ where: { eventId }, select: { seriesId: true, event: { select: { organizerId: true } } } });
  let seriesDates: FeedbackTrend["seriesDates"] = [];
  if (membership) {
    const members = await prisma.eventSeriesEvent.findMany({
      where: { seriesId: membership.seriesId, event: { organizerId: membership.event.organizerId } },
      select: { position: true, event: { select: { id: true, title: true, startDate: true } } },
    });
    const ids = members.map((member) => member.event.id);
    const stats = await prisma.eventFeedback.groupBy({ by: ["eventId"], where: { eventId: { in: ids } }, _avg: { rating: true }, _count: { _all: true } });
    const statsById = new Map(stats.map((row) => [row.eventId, row]));
    seriesDates = members
      .map((member) => {
        const stat = statsById.get(member.event.id);
        const count = stat?._count._all ?? 0;
        return {
          eventId: member.event.id,
          title: member.event.title,
          startDate: member.event.startDate,
          count,
          average: count && stat?._avg.rating != null ? Math.round(stat._avg.rating * 10) / 10 : null,
          current: member.event.id === eventId,
          position: member.position,
        };
      })
      .sort((a, b) => (a.startDate?.getTime() ?? Infinity) - (b.startDate?.getTime() ?? Infinity) || a.position - b.position)
      .map(({ position: _position, ...rest }) => rest);
  }

  return { overTime, byTicketType, noTicket, seriesDates };
}
