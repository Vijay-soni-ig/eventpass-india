import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * Event reminders for ticket holders and registrants: one the evening before
 * and one the morning of the event, on every channel the person allows (in-app,
 * email, push, WhatsApp).
 *
 * The notification worker calls runEventReminderTick on every tick. A reminder
 * is sent once the event's own clock passes its time (18:00 the day before,
 * early morning on the day), to whoever holds a ticket or a confirmed seat at
 * that moment, so people who bought late are included. event_reminder_runs
 * records what already went out, so ticking often never sends twice, and each
 * person's notification has a deterministic idempotency key as a second guard.
 * A reminder more than a few hours late (the worker was down) is skipped rather
 * than sent at a silly hour, and nothing is sent once the event has started.
 */

export const REMINDER_KINDS = ["DAY_BEFORE", "MORNING"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const REMINDER_EVENT_TYPE: Record<ReminderKind, string> = {
  DAY_BEFORE: "EVENT_REMINDER_DAY_BEFORE",
  MORNING: "EVENT_REMINDER_MORNING",
};

const DEFAULT_TIMEZONE = "Asia/Kolkata";
const DAY_BEFORE_AT = "18:00";
const MORNING_AT = "07:00";
const LATEST_MORNING_GAP_HOURS = 2;
const STALE_AFTER_MS = 6 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

function safeTimezone(timezone: string | null | undefined): string {
  if (!timezone) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function offsetAt(utcMs: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const wallAsUtc = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second"));
  return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
}

/** The instant a wall-clock time ("2026-12-14", "18:00") happens in a timezone. */
export function zonedWallTimeToUtc(dateIso: string, time: string, timezone: string): Date {
  const [year, month, day] = dateIso.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const zone = safeTimezone(timezone);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetAt(guess, zone);
  const second = guess - offsetAt(first, zone);
  return new Date(second);
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(dateIso: string, days: number): string {
  return isoDate(new Date(Date.parse(`${dateIso}T00:00:00Z`) + days * DAY_MS));
}

function validTime(time: string | null | undefined): string | null {
  return time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
}

export interface ReminderEventTiming {
  startDate: Date;
  startTime: string | null;
  timezone: string | null;
}

/** When the event begins; an all-day event counts as starting at the end of its day so the morning reminder is never cut off. */
export function eventStartInstant(event: ReminderEventTiming): Date {
  return zonedWallTimeToUtc(isoDate(event.startDate), validTime(event.startTime) ?? "23:59", safeTimezone(event.timezone));
}

/** The moment a reminder should go out. The morning one goes out earlier for events that start early. */
export function reminderDueAt(kind: ReminderKind, event: ReminderEventTiming): Date {
  const zone = safeTimezone(event.timezone);
  const day = isoDate(event.startDate);
  if (kind === "DAY_BEFORE") return zonedWallTimeToUtc(addDays(day, -1), DAY_BEFORE_AT, zone);
  const start = validTime(event.startTime);
  const morning = zonedWallTimeToUtc(day, MORNING_AT, zone);
  if (!start) return morning;
  const earliest = new Date(zonedWallTimeToUtc(day, start, zone).getTime() - LATEST_MORNING_GAP_HOURS * 60 * 60_000);
  return earliest < morning ? earliest : morning;
}

/** True while a reminder should go out: its time has come, it is not badly late, and the event has not started. */
export function isReminderDue(kind: ReminderKind, event: ReminderEventTiming, now: Date): boolean {
  const due = reminderDueAt(kind, event).getTime();
  const nowMs = now.getTime();
  return nowMs >= due && nowMs - due <= STALE_AFTER_MS && nowMs < eventStartInstant(event).getTime();
}

function whenText(event: ReminderEventTiming): string {
  const date = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(event.startDate);
  const time = validTime(event.startTime);
  if (!time) return date;
  const [hour, minute] = time.split(":").map(Number);
  const suffix = hour >= 12 ? "pm" : "am";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${date} at ${twelve}:${String(minute).padStart(2, "0")} ${suffix}`;
}

interface ReminderEvent extends ReminderEventTiming {
  id: string;
  title: string;
  venue: string | null;
  city: string | null;
  attendanceMode: string;
  /** Where ticket holders join an online or hybrid event. Goes to people with a paid ticket or a confirmed seat. */
  onlineJoinUrl?: string | null;
}

function placeText(event: ReminderEvent): string {
  if (event.attendanceMode === "ONLINE") return " (online)";
  const place = [event.venue, event.city].filter((part): part is string => Boolean(part && part.trim())).join(", ");
  return place ? ` at ${place}` : "";
}

/**
 * `hidden`: the only tickets are ones that stay hidden until the account's address is confirmed (lib/unprovenEmail.ts).
 * The reminder also shows in the app, so it must not carry the link to join.
 */
export function reminderContent(kind: ReminderKind, event: ReminderEvent, hasTicket: boolean, hidden = false) {
  const when = whenText(event);
  // Every recipient holds a paid ticket or a confirmed seat, so each may have the link.
  const joinLine = event.attendanceMode !== "IN_PERSON" && event.onlineJoinUrl ? ` Join online: ${event.onlineJoinUrl}` : "";
  const ticketLine = hidden
    ? ` Your ticket came by email. Confirm your email address on ExhibitTix to also see it${joinLine ? " and the link to join" : ""} in My Tickets.`
    : (hasTicket ? " Your ticket is in My Tickets." : "") + joinLine;
  if (kind === "DAY_BEFORE") {
    return {
      title: `Tomorrow: ${event.title}`,
      message: `${event.title} is tomorrow, ${when}${placeText(event)}.${ticketLine}`,
      when,
    };
  }
  return {
    title: `Today: ${event.title}`,
    message: `${event.title} is today, ${when}${placeText(event)}.${ticketLine}`,
    when,
  };
}

/** People who hold a paid ticket or a confirmed seat for the event, with whether they have a ticket to show. */
async function listReminderRecipients(eventId: string): Promise<Map<string, { hasTicket: boolean; hidden?: boolean }>> {
  const [orders, registrations] = await Promise.all([
    // Whoever holds a live ticket now: a ticket moved to someone else reminds the new holder, and a cancelled or refunded one reminds nobody.
    prisma.eventTicket.findMany({ where: { eventId, status: { in: ["ACTIVE", "USED"] } }, select: { userId: true, user: { select: { emailVerifiedAt: true, guestSince: true } }, eventTicketOrder: { select: { userId: true, counterSale: { select: { id: true } } } } } }),
    prisma.eventRegistration.findMany({ where: { eventId, status: "CONFIRMED", userId: { not: null } }, select: { userId: true }, distinct: ["userId"] }),
  ]);
  const recipients = new Map<string, { hasTicket: boolean; hidden?: boolean }>();
  for (const row of registrations) if (row.userId) recipients.set(row.userId, { hasTicket: false });
  for (const row of orders) {
    // An account that a counter made has no reader but the address itself until someone opens it from there.
    const readable = row.user.emailVerifiedAt !== null || row.user.guestSince !== null || (row.eventTicketOrder.userId === row.userId && !row.eventTicketOrder.counterSale);
    const known = recipients.get(row.userId);
    recipients.set(row.userId, { hasTicket: true, hidden: !readable && (!known || known.hidden === true) });
  }
  return recipients;
}

async function sendReminder(kind: ReminderKind, event: ReminderEvent): Promise<number> {
  // Claim first: only the runner that inserts the row sends, so two workers never double up.
  const claimed = await prisma.eventReminderRun.createMany({ data: [{ eventId: event.id, kind }], skipDuplicates: true });
  if (claimed.count === 0) return 0;
  try {
    const recipients = await listReminderRecipients(event.id);
    for (const [userId, { hasTicket, hidden }] of recipients) {
      const content = reminderContent(kind, event, hasTicket, hidden);
      await enqueueNotificationIntent({
        eventKey: `event-reminder:${kind}:${event.id}`,
        idempotencyKey: `event-reminder:${kind}:${event.id}:${userId}`,
        eventType: REMINDER_EVENT_TYPE[kind],
        entityType: "Event",
        entityId: event.id,
        payload: {
          userId,
          eventId: event.id,
          eventTitle: event.title,
          title: content.title,
          message: content.message,
          actionUrl: hasTicket ? "/my-tickets" : `/event/${event.id}`,
          whatsappParameters: [event.title, content.when],
        },
      });
    }
    await prisma.eventReminderRun.update({ where: { eventId_kind: { eventId: event.id, kind } }, data: { recipients: recipients.size } });
    return recipients.size;
  } catch (error) {
    // Release the claim so the next tick retries; the per-person keys stop anyone getting it twice.
    await prisma.eventReminderRun.deleteMany({ where: { eventId: event.id, kind } });
    throw error;
  }
}

/**
 * Sends every reminder that has come due. Returns how many reminders (an event
 * and a kind) went out in this call.
 */
export async function runEventReminderTick(now: Date = new Date(), limit = 50): Promise<number> {
  const today = Date.parse(`${isoDate(now)}T00:00:00Z`);
  const events = await prisma.event.findMany({
    where: {
      status: "PUBLISHED",
      archivedAt: null,
      startDate: { gte: new Date(today - DAY_MS), lte: new Date(today + 2 * DAY_MS) },
    },
    orderBy: { startDate: "asc" },
    take: limit,
    select: {
      id: true,
      title: true,
      startDate: true,
      startTime: true,
      timezone: true,
      venue: true,
      city: true,
      attendanceMode: true,
      onlineJoinUrl: true,
      reminderRuns: { select: { kind: true } },
    },
  });

  let sent = 0;
  for (const row of events) {
    if (!row.startDate) continue;
    const event: ReminderEvent = { ...row, startDate: row.startDate };
    const done = new Set(row.reminderRuns.map((run) => run.kind));
    for (const kind of REMINDER_KINDS) {
      if (done.has(kind) || !isReminderDue(kind, event, now)) continue;
      try {
        const recipients = await sendReminder(kind, event);
        if (recipients > 0) sent += 1;
      } catch (error) {
        console.error(JSON.stringify({
          event: "event_reminder_failed",
          eventId: event.id,
          kind,
          message: error instanceof Error ? error.message : "Unknown reminder error",
        }));
      }
    }
  }
  return sent;
}
