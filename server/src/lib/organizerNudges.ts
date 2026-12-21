import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * Two getting-started tips for new organizers, each sent at most once per organizer:
 *
 * - ORGANIZER_NUDGE_FIRST_EVENT: two days after signing up with no event at all (not even an archived one).
 * - ORGANIZER_NUDGE_PUBLISH: three days after the organizer's oldest draft was created, when nothing has
 *   ever been published.
 *
 * Each tip stops after two weeks, so switching this on never mails old accounts, and never goes to a
 * suspended organizer. The idempotency key is the organizer and the kind, so ticking often, running two
 * workers, or restarting cannot send one twice. The people who get it are the team members who can edit
 * events, and each of them can unsubscribe from this kind of email.
 */
export const FIRST_EVENT_AFTER_MS = 2 * 24 * 60 * 60_000;
export const PUBLISH_AFTER_MS = 3 * 24 * 60 * 60_000;
export const GIVE_UP_AFTER_MS = 14 * 24 * 60 * 60_000;
export const CHECK_EVERY_MS = 10 * 60_000;
const BATCH = 50;

let lastCheckedAt = 0;

export async function runOrganizerNudgeTick(now = Date.now(), { force = false } = {}): Promise<number> {
  if (!force && now - lastCheckedAt < CHECK_EVERY_MS) return 0;
  lastCheckedAt = now;
  return (await queueFirstEventNudges(now)) + (await queuePublishNudges(now));
}

async function queueFirstEventNudges(now: number): Promise<number> {
  const organizers = await prisma.organizer.findMany({
    where: {
      suspended: false,
      createdAt: { lte: new Date(now - FIRST_EVENT_AFTER_MS), gte: new Date(now - GIVE_UP_AFTER_MS) },
      events: { none: {} },
    },
    orderBy: { createdAt: "asc" },
    take: BATCH,
    select: { id: true },
  });
  let queued = 0;
  for (const organizer of organizers) {
    const key = `organizer-nudge:first-event:${organizer.id}`;
    const result = await enqueueNotificationIntent({
      eventKey: key,
      idempotencyKey: key,
      eventType: "ORGANIZER_NUDGE_FIRST_EVENT",
      entityType: "Organizer",
      entityId: organizer.id,
      payload: { organizerId: organizer.id },
    });
    if (result.created) queued += 1;
  }
  return queued;
}

async function queuePublishNudges(now: number): Promise<number> {
  const drafts = await prisma.event.findMany({
    where: {
      status: "DRAFT",
      archivedAt: null,
      createdAt: { lte: new Date(now - PUBLISH_AFTER_MS), gte: new Date(now - GIVE_UP_AFTER_MS) },
      organizer: { suspended: false, events: { none: { status: { in: ["PUBLISHED", "PAUSED", "COMPLETED", "CANCELLED"] } } } },
    },
    orderBy: { createdAt: "asc" },
    take: BATCH,
    select: { id: true, title: true, organizerId: true },
  });
  let queued = 0;
  const seen = new Set<string>();
  for (const draft of drafts) {
    if (seen.has(draft.organizerId)) continue;
    seen.add(draft.organizerId);
    const key = `organizer-nudge:publish:${draft.organizerId}`;
    const result = await enqueueNotificationIntent({
      eventKey: key,
      idempotencyKey: key,
      eventType: "ORGANIZER_NUDGE_PUBLISH",
      entityType: "Event",
      entityId: draft.id,
      payload: { organizerId: draft.organizerId, eventId: draft.id, eventTitle: draft.title },
    });
    if (result.created) queued += 1;
  }
  return queued;
}
