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
