import { createHash } from "crypto";
import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { listAttendeeRecipientIds } from "./eventCancellation";
import { logAudit } from "./audit";

/**
 * When a published event moves (dates, times, venue or city), everyone who
 * already holds something for it must be told: ticket buyers, registrants and
 * exhibitors. The follower notice in routes/exhibitions.ts only reaches people
 * who follow the organizer, which is not the same group.
 *
 * Recipients are resolved on the server from our own orders, registrations and
 * participations. Each notice has a deterministic idempotency key that includes
 * the new schedule, so saving the same schedule twice never sends twice, while
 * a genuine second change does notify again. Never throws: a notification
 * problem must not fail the organizer's save.
 */

export interface ScheduleSnapshot {
  startDate: Date | null;
  endDate: Date | null;
  startTime?: string | null;
  endTime?: string | null;
  venue: string | null;
  city: string | null;
}

const ACTIVE_PARTICIPATION_STATUSES = ["applied", "approved", "stall_pending", "stall_reserved", "payment_pending", "confirmed"] as const;

function day(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

function prettyDay(date: Date | null): string {
  return date
    ? date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    : "";
}

export function scheduleChanged(before: ScheduleSnapshot, after: ScheduleSnapshot): boolean {
  return (
    day(before.startDate) !== day(after.startDate) ||
    day(before.endDate) !== day(after.endDate) ||
    (before.startTime ?? null) !== (after.startTime ?? null) ||
    (before.endTime ?? null) !== (after.endTime ?? null) ||
    (before.venue ?? null) !== (after.venue ?? null) ||
    (before.city ?? null) !== (after.city ?? null)
  );
}

export function describeSchedule(after: ScheduleSnapshot, before: ScheduleSnapshot): { newWhen: string; newWhere: string } {
  const datesChanged =
    day(before.startDate) !== day(after.startDate) ||
    day(before.endDate) !== day(after.endDate) ||
    (before.startTime ?? null) !== (after.startTime ?? null) ||
    (before.endTime ?? null) !== (after.endTime ?? null);
  let newWhen = "";
  if (datesChanged && after.startDate) {
    const start = prettyDay(after.startDate);
    const end = after.endDate && day(after.endDate) !== day(after.startDate) ? ` to ${prettyDay(after.endDate)}` : "";
    const time = after.startTime ? `, ${after.startTime}${after.endTime ? ` to ${after.endTime}` : ""}` : "";
    newWhen = `${start}${end}${time}`;
  }
  const venueChanged = (before.venue ?? null) !== (after.venue ?? null) || (before.city ?? null) !== (after.city ?? null);
  const newWhere = venueChanged ? [after.venue, after.city].filter(Boolean).join(", ") : "";
  return { newWhen, newWhere };
}

export async function notifyScheduleChange(input: {
  eventId: string | null;
  exhibitionId: string | null;
  title: string;
  before: ScheduleSnapshot;
  after: ScheduleSnapshot;
  actorUserId: string | null;
}): Promise<void> {
  try {
    const { eventId, exhibitionId, title, before, after, actorUserId } = input;
    if (!eventId && !exhibitionId) return;
    if (!scheduleChanged(before, after)) return;

    const subject = eventId ?? exhibitionId!;
    const { newWhen, newWhere } = describeSchedule(after, before);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([day(after.startDate), day(after.endDate), after.startTime ?? null, after.endTime ?? null, after.venue ?? null, after.city ?? null]))
      .digest("hex")
      .slice(0, 16);
    const payloadBase = { eventId, exhibitionId, eventTitle: title, newWhen, newWhere };

    const attendeeIds = await listAttendeeRecipientIds(eventId, exhibitionId);
    for (const userId of attendeeIds) {
      const key = `event-schedule:${subject}:${fingerprint}:attendee:${userId}`;
      await enqueueNotificationIntent({
        eventKey: key,
        idempotencyKey: key,
        eventType: "EVENT_SCHEDULE_CHANGED_ATTENDEE",
        entityType: eventId ? "Event" : "Exhibition",
        entityId: subject,
        payload: { ...payloadBase, userId },
        actorUserId,
      });
    }

    const participations = exhibitionId
      ? await prisma.exhibitionExhibitor.findMany({
          where: { exhibitionId, status: { in: [...ACTIVE_PARTICIPATION_STATUSES] } },
          select: { id: true },
        })
      : [];
    for (const { id } of participations) {
      const key = `event-schedule:${subject}:${fingerprint}:exhibitor:${id}`;
      await enqueueNotificationIntent({
        eventKey: key,
        idempotencyKey: key,
        eventType: "EVENT_SCHEDULE_CHANGED_EXHIBITOR",
        entityType: "ExhibitionExhibitor",
        entityId: id,
        payload: payloadBase,
        actorUserId,
      });
    }

    await logAudit({
      actorUserId,
      action: "event.schedule_change_notices_queued",
      entityType: eventId ? "Event" : "Exhibition",
      entityId: subject,
      metadata: { attendees: attendeeIds.length, exhibitors: participations.length },
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "schedule_change_notice_error", message: error instanceof Error ? error.message : String(error) }));
  }
}
