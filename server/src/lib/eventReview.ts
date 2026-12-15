import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * Pre-live review. While PlatformSettings.requireEventReview is on, an organizer that has no approved
 * event yet cannot take an event live until a super admin approves it. Trying to publish is how the
 * organizer asks: the attempt is refused with EVENT_REVIEW_REQUIRED and the event is queued for review.
 * Approving does NOT publish: the organizer publishes as usual, so every readiness check still runs.
 * The first approval makes the organizer trusted, so their later events skip the review.
 */
export const EVENT_REVIEW_REQUIRED_MESSAGE =
  "New organizers' first event is checked by our team before it goes live. We have sent it for review and will tell you as soon as it is approved, then you can publish it.";

export class EventReviewError extends Error {
  constructor(public readonly code: "NOT_FOUND" | "NOT_PENDING", message: string) {
    super(message);
  }
}

/** True when this event may not go live yet. Queues the review the first time (idempotent). */
export async function requireReviewBeforeLive(eventId: string | null | undefined, actorUserId: string): Promise<boolean> {
  if (!eventId) return false;
  const settings = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { requireEventReview: true } });
  if (!settings?.requireEventReview) return false;
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, title: true, organizerId: true, reviewApprovedAt: true, reviewRequestedAt: true, organizer: { select: { eventReviewTrustedAt: true } } },
  });
  if (!event || event.reviewApprovedAt || event.organizer.eventReviewTrustedAt) return false;
  if (!event.reviewRequestedAt) {
    await prisma.event.update({ where: { id: event.id }, data: { reviewRequestedAt: new Date(), reviewRejectedAt: null, reviewRejectionReason: null } });
    await logAudit({ actorUserId, action: "event.review_requested", entityType: "Event", entityId: event.id, metadata: {} });
  }
  return true;
}

/** True when a brand-new event of this organizer would need review before going live (no row exists yet, so nothing is queued). */
export async function reviewAppliesToNewEvent(organizerId: string): Promise<boolean> {
  const settings = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { requireEventReview: true } });
  if (!settings?.requireEventReview) return false;
  const organizer = await prisma.organizer.findUnique({ where: { id: organizerId }, select: { eventReviewTrustedAt: true } });
  return !!organizer && !organizer.eventReviewTrustedAt;
}

export const EVENT_REVIEW_SAVE_DRAFT_MESSAGE =
  "New organizers' first event is checked by our team before it goes live. Save it as a draft, then publish it to send it for review.";

async function notify(kind: "EVENT_REVIEW_APPROVED" | "EVENT_REVIEW_REJECTED", event: { id: string; title: string; organizerId: string }, stamp: Date, reason: string | null, actorUserId: string) {
  await enqueueNotificationIntent({
    eventKey: `event-review:${event.id}:${kind}:${stamp.getTime()}`,
    idempotencyKey: `event-review:${event.id}:${kind}:${stamp.getTime()}`,
    eventType: kind,
    entityType: "Event",
    entityId: event.id,
    payload: { organizerId: event.organizerId, eventTitle: event.title, reason: reason ?? "", actionUrl: `/organizer/events/${event.id}` },
    actorUserId,
  }).catch((error) => console.error(JSON.stringify({ event: "event_review_notice_error", message: String(error) })));
}

export async function listPendingReviews() {
  const events = await prisma.event.findMany({
    where: { reviewRequestedAt: { not: null }, reviewApprovedAt: null, reviewRejectedAt: null, archivedAt: null },
    orderBy: { reviewRequestedAt: "asc" },
    take: 100,
    select: {
      id: true, title: true, eventType: true, city: true, venue: true, startDate: true, endDate: true, status: true, reviewRequestedAt: true,
      organizer: { select: { id: true, name: true, kycStatus: true } },
    },
  });
  return events.map((e) => ({ ...e, organizer: { id: e.organizer.id, name: e.organizer.name, kycStatus: e.organizer.kycStatus } }));
}

export async function approveReview(input: { eventId: string; adminUserId: string }) {
  const now = new Date();
  const event = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "events" WHERE "id" = ${input.eventId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (rows.length === 0) throw new EventReviewError("NOT_FOUND", "Event not found");
    const current = await tx.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { id: true, title: true, organizerId: true, reviewRequestedAt: true, reviewApprovedAt: true } });
    if (!current.reviewRequestedAt || current.reviewApprovedAt) throw new EventReviewError("NOT_PENDING", "This event is not waiting for review.");
    await tx.event.update({ where: { id: current.id }, data: { reviewApprovedAt: now, reviewApprovedById: input.adminUserId, reviewRejectedAt: null, reviewRejectionReason: null } });
    await tx.organizer.updateMany({ where: { id: current.organizerId, eventReviewTrustedAt: null }, data: { eventReviewTrustedAt: now } });
    return current;
  });
  await logAudit({ actorUserId: input.adminUserId, action: "event.review_approved", entityType: "Event", entityId: event.id, metadata: {} });
  await notify("EVENT_REVIEW_APPROVED", event, now, null, input.adminUserId);
  return { eventId: event.id };
}

export async function rejectReview(input: { eventId: string; adminUserId: string; reason: string }) {
  const now = new Date();
  const event = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "events" WHERE "id" = ${input.eventId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (rows.length === 0) throw new EventReviewError("NOT_FOUND", "Event not found");
    const current = await tx.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { id: true, title: true, organizerId: true, reviewRequestedAt: true, reviewApprovedAt: true } });
    if (!current.reviewRequestedAt || current.reviewApprovedAt) throw new EventReviewError("NOT_PENDING", "This event is not waiting for review.");
    // Clearing the request lets the organizer fix the event and ask again by publishing.
    await tx.event.update({ where: { id: current.id }, data: { reviewRequestedAt: null, reviewRejectedAt: now, reviewRejectionReason: input.reason } });
    return current;
  });
  await logAudit({ actorUserId: input.adminUserId, action: "event.review_rejected", entityType: "Event", entityId: event.id, metadata: { reason: input.reason } });
  await notify("EVENT_REVIEW_REJECTED", event, now, input.reason, input.adminUserId);
  return { eventId: event.id };
}
