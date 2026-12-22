import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * A weekly reminder to an organizer's team when exhibitor applications or ticket/stall refund
 * requests have been waiting on them for 3 days or more. Without it an exhibitor or a buyer waits
 * for as long as the organizer happens not to open the screen.
 *
 * It only reminds: nothing is approved, declined or refunded for the organizer. Items older than
 * 30 days are left out so switching this on never digs up old history. One reminder per organizer
 * per week (the idempotency key carries the week number), so ticking often or running two workers
 * cannot send it twice. It goes to the team members who can edit events, and each can unsubscribe.
 */
export const REMIND_AFTER_MS = 3 * 24 * 60 * 60_000;
export const GIVE_UP_AFTER_MS = 30 * 24 * 60 * 60_000;
export const WEEK_MS = 7 * 24 * 60 * 60_000;
export const CHECK_EVERY_MS = 60 * 60_000;
const BATCH = 200;

let lastCheckedAt = 0;

export function resetPendingReminderStateForTests(): void {
  lastCheckedAt = 0;
}

export async function runOrganizerPendingReminderTick(now = Date.now(), { force = false } = {}): Promise<number> {
  if (!force && now - lastCheckedAt < CHECK_EVERY_MS) return 0;
  lastCheckedAt = now;
  const window = { lte: new Date(now - REMIND_AFTER_MS), gte: new Date(now - GIVE_UP_AFTER_MS) };

  const [exhibitionApplications, eventApplications, refundRequests] = await Promise.all([
    prisma.exhibitionExhibitor.findMany({
      where: { status: "applied", createdAt: window, exhibition: { organizer: { suspended: false } } },
      select: { exhibition: { select: { organizerId: true } } },
      take: BATCH,
    }),
    prisma.eventExhibitorParticipation.findMany({
      where: { status: "APPLIED", createdAt: window, event: { archivedAt: null, organizer: { suspended: false } } },
      select: { event: { select: { organizerId: true } } },
      take: BATCH,
    }),
    prisma.refundRequest.findMany({
      where: { status: "PENDING", createdAt: window },
      select: { organizerId: true },
      take: BATCH,
    }),
  ]);

  const waiting = new Map<string, { applications: number; refundRequests: number }>();
  const bump = (organizerId: string | null | undefined, field: "applications" | "refundRequests") => {
    if (!organizerId) return;
    const entry = waiting.get(organizerId) ?? { applications: 0, refundRequests: 0 };
    entry[field] += 1;
    waiting.set(organizerId, entry);
  };
  for (const row of exhibitionApplications) bump(row.exhibition.organizerId, "applications");
  for (const row of eventApplications) bump(row.event.organizerId, "applications");
  for (const row of refundRequests) bump(row.organizerId, "refundRequests");

  // Refund requests carry only the organizer id, so suspended organizers are dropped here.
  const suspended = waiting.size === 0 ? [] : await prisma.organizer.findMany({ where: { id: { in: [...waiting.keys()] }, suspended: true }, select: { id: true } });
  for (const { id } of suspended) waiting.delete(id);

  const week = Math.floor(now / WEEK_MS);
  let queued = 0;
  for (const [organizerId, counts] of waiting) {
    const key = `organizer-pending:${organizerId}:${week}`;
    const result = await enqueueNotificationIntent({
      eventKey: key,
      idempotencyKey: key,
      eventType: "ORGANIZER_PENDING_REMINDER",
      entityType: "Organizer",
      entityId: organizerId,
      payload: { organizerId, applications: counts.applications, refundRequests: counts.refundRequests },
    });
    if (result.created) queued += 1;
  }
  return queued;
}
