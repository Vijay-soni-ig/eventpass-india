import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { holdEvent, releaseEvent, EventModerationError } from "./eventModeration";

/**
 * Suspending an organizer takes every live event of theirs off sale, using the same platform hold as a single
 * event hold (listings and checkout already refuse a held event). Only holds this file placed are lifted when
 * the organizer is reactivated, so an event an admin held for its own reason stays held.
 */
export const SUSPENSION_HOLD_PREFIX = "Organizer suspended: ";

export async function holdEventsForSuspendedOrganizer(organizerId: string, adminUserId: string, reason: string) {
  const events = await prisma.event.findMany({
    where: { organizerId, archivedAt: null, status: { in: ["PUBLISHED"] }, moderationHeldAt: null },
    select: { id: true },
  });
  let held = 0;
  for (const { id } of events) {
    try {
      await holdEvent({ eventId: id, adminUserId, reason: `${SUSPENSION_HOLD_PREFIX}${reason}`.slice(0, 500) });
      held++;
    } catch (error) {
      if (!(error instanceof EventModerationError)) throw error;
    }
  }
  return held;
}

export async function releaseEventsHeldBySuspension(organizerId: string, adminUserId: string) {
  const events = await prisma.event.findMany({
    where: { organizerId, archivedAt: null, moderationHeldAt: { not: null }, moderationReason: { startsWith: SUSPENSION_HOLD_PREFIX } },
    select: { id: true },
  });
  let released = 0;
  for (const { id } of events) {
    try {
      await releaseEvent({ eventId: id, adminUserId, note: "Organizer reactivated" });
      released++;
    } catch (error) {
      if (!(error instanceof EventModerationError)) throw error;
    }
  }
  return released;
}

/** Tells the organizer team their account was suspended or reactivated (in-app and email). Never blocks the admin action. */
export async function notifyOrganizerSuspension(kind: "ORGANIZER_SUSPENDED" | "ORGANIZER_REACTIVATED", organizerId: string, adminUserId: string, reason: string | null) {
  const key = `organizer-suspension:${organizerId}:${kind}:${Date.now()}`;
  await enqueueNotificationIntent({
    eventKey: key,
    idempotencyKey: key,
    eventType: kind,
    entityType: "Organizer",
    entityId: organizerId,
    payload: { organizerId, reason: reason ?? "" },
    actorUserId: adminUserId,
  }).catch((error) => console.error(JSON.stringify({ event: "organizer_suspension_notice_error", message: String(error) })));
}
