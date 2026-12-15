import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * "You left tickets behind": once, a little while after a ticket hold ran out unpaid, the person who made
 * it gets one reminder that the event still has tickets. Never for someone who has since bought, holds a
 * new reservation, or whose event is over, cancelled, on hold or no longer selling that ticket. The idempotency
 * key is the person and the event, so each person hears about each event at most once, however often this ticks.
 */
export const REMINDER_AFTER_MS = 30 * 60_000;
export const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;
const BATCH = 100;

export async function runAbandonedCheckoutTick(now = Date.now()): Promise<number> {
  const today = new Date(new Date(now).toISOString().slice(0, 10));
  const candidates = await prisma.eventTicketReservation.findMany({
    where: {
      status: "EXPIRED",
      expiresAt: { lte: new Date(now - REMINDER_AFTER_MS), gte: new Date(now - GIVE_UP_AFTER_MS) },
      OR: [{ orderId: null }, { order: { status: { not: "PAID" } } }],
      eventTicketType: { status: "ACTIVE" },
      event: {
        status: "PUBLISHED",
        archivedAt: null,
        moderationHeldAt: null,
        OR: [{ endDate: null }, { endDate: { gte: today } }],
      },
      user: { suspended: false },
    },
    orderBy: { expiresAt: "asc" },
    take: BATCH,
    select: { id: true, userId: true, eventId: true, event: { select: { title: true } } },
  });

  let queued = 0;
  const seen = new Set<string>();
  for (const reservation of candidates) {
    const pair = `${reservation.userId}:${reservation.eventId}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const [bought, holding] = await Promise.all([
      prisma.eventTicket.count({ where: { userId: reservation.userId, eventId: reservation.eventId, status: { in: ["ACTIVE", "USED"] } } }),
      prisma.eventTicketReservation.count({ where: { userId: reservation.userId, eventId: reservation.eventId, status: { in: ["ACTIVE", "CONVERTED"] } } }),
    ]);
    if (bought > 0 || holding > 0) continue;
    const key = `abandoned-checkout:${reservation.userId}:${reservation.eventId}`;
    const result = await enqueueNotificationIntent({
      eventKey: key,
      idempotencyKey: key,
      eventType: "EVENT_CHECKOUT_REMINDER",
      entityType: "Event",
      entityId: reservation.eventId,
      payload: { userId: reservation.userId, eventId: reservation.eventId, eventTitle: reservation.event.title, actionUrl: `/event/${reservation.eventId}` },
    });
    if (result.created) queued += 1;
  }
  return queued;
}
