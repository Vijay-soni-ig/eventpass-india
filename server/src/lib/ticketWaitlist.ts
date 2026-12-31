import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { assertTicketTypeSellable, type TicketTypeForHold } from "./eventTicketHolds";
import { getTicketInventoryUsage } from "./ticketInventory";

/**
 * Waitlist for a sold-out ticket type. Joining is allowed only while the type is genuinely sold out (the check
 * is on the server, from the same inventory count the checkout uses). Nothing is held for anyone: when stock
 * frees up, the oldest people who have not been told yet get ONE notice each, as many as there are free tickets,
 * and then it is first come, first served at checkout.
 */
export const WAITLIST_NOTICE_WINDOW_MS = 24 * 60 * 60_000;
const MAX_TYPES_PER_TICK = 50;

export class WaitlistError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function remainingStock(ticket: { id: string; capacity: number; legacyTicketTypeId: string | null }, now: Date) {
  const usage = await getTicketInventoryUsage(prisma, { legacyTicketTypeId: ticket.legacyTicketTypeId, eventTicketTypeId: ticket.id }, now);
  return ticket.capacity - usage.totalConsumedQuantity;
}

export async function joinWaitlist(userId: string, eventTicketTypeId: string, now = new Date()) {
  const ticket = await prisma.eventTicketType.findUnique({
    where: { id: eventTicketTypeId },
    include: { legacyTicketType: { select: { exhibitionId: true } }, event: { select: { id: true, eventType: true, status: true, visibility: true, archivedAt: true, startDate: true, endDate: true, timezone: true, exhibition: true, moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } } } } },
  });
  if (!ticket) throw new WaitlistError(404, "Ticket type not found");
  try {
    assertTicketTypeSellable(ticket as TicketTypeForHold, { quantity: 1 }, now);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    throw new WaitlistError(code === "TICKET_NOT_AVAILABLE" ? 404 : 409, "This ticket is not on sale, so there is no waitlist for it.");
  }
  if ((await remainingStock(ticket, now)) > 0) throw new WaitlistError(409, "Tickets are still available. You can book them now.");

  // Joining again after a notice puts the person at the back of the queue, un-notified.
  const existing = await prisma.eventTicketWaitlist.findUnique({ where: { eventTicketTypeId_userId: { eventTicketTypeId, userId } } });
  if (existing && !existing.notifiedAt) return { joined: true, alreadyOnList: true };
  await prisma.eventTicketWaitlist.upsert({
    where: { eventTicketTypeId_userId: { eventTicketTypeId, userId } },
    create: { eventTicketTypeId, eventId: ticket.eventId, userId },
    update: { notifiedAt: null, createdAt: now },
  });
  return { joined: true, alreadyOnList: false };
}

export async function leaveWaitlist(userId: string, eventTicketTypeId: string) {
  await prisma.eventTicketWaitlist.deleteMany({ where: { eventTicketTypeId, userId } });
}

export async function isOnWaitlist(userId: string, eventTicketTypeId: string) {
  const row = await prisma.eventTicketWaitlist.findUnique({ where: { eventTicketTypeId_userId: { eventTicketTypeId, userId } }, select: { notifiedAt: true } });
  return Boolean(row && !row.notifiedAt);
}

/** Tells the oldest waiting people when tickets have freed up. Returns how many notices were queued. */
export async function runWaitlistTick(now = new Date()): Promise<number> {
  const today = new Date(now.toISOString().slice(0, 10));
  const types = await prisma.eventTicketWaitlist.findMany({
    where: { notifiedAt: null },
    distinct: ["eventTicketTypeId"],
    select: { eventTicketTypeId: true },
    take: MAX_TYPES_PER_TICK,
  });
  let queued = 0;
  for (const { eventTicketTypeId } of types) {
    const ticket = await prisma.eventTicketType.findFirst({
      where: {
        id: eventTicketTypeId,
        status: "ACTIVE",
        event: { status: "PUBLISHED", archivedAt: null, moderationHeldAt: null, OR: [{ endDate: null }, { endDate: { gte: today } }] },
      },
      select: { id: true, name: true, capacity: true, legacyTicketTypeId: true, eventId: true, saleStartsAt: true, saleEndsAt: true, event: { select: { title: true } } },
    });
    if (!ticket) continue;
    if ((ticket.saleStartsAt && ticket.saleStartsAt > now) || (ticket.saleEndsAt && ticket.saleEndsAt <= now)) continue;
    // People told in the last day are still on their way to the checkout: their tickets count as spoken for.
    const [free, spokenFor] = await Promise.all([
      remainingStock(ticket, now),
      prisma.eventTicketWaitlist.count({ where: { eventTicketTypeId, notifiedAt: { gte: new Date(now.getTime() - WAITLIST_NOTICE_WINDOW_MS) } } }),
    ]);
    const room = free - spokenFor;
    if (room <= 0) continue;
    const waiting = await prisma.eventTicketWaitlist.findMany({
      where: { eventTicketTypeId, notifiedAt: null, user: { suspended: false } },
      orderBy: { createdAt: "asc" },
      take: room,
    });
    for (const entry of waiting) {
      // Claim the row first so two workers never tell the same person twice.
      const claimed = await prisma.eventTicketWaitlist.updateMany({ where: { id: entry.id, notifiedAt: null }, data: { notifiedAt: now } });
      if (claimed.count === 0) continue;
      const key = `waitlist-spot:${entry.id}:${now.getTime()}`;
      const result = await enqueueNotificationIntent({
        eventKey: key,
        idempotencyKey: key,
        eventType: "EVENT_WAITLIST_SPOT",
        entityType: "Event",
        entityId: ticket.eventId,
        payload: { userId: entry.userId, eventId: ticket.eventId, eventTitle: ticket.event.title, ticketName: ticket.name, actionUrl: `/event/${ticket.eventId}/tickets` },
      });
      if (result.created) queued += 1;
    }
  }
  return queued;
}
