import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * "Notify me when sales open". While an event's tickets are not on sale yet but a sale date is set, a signed-in
 * visitor can ask for one email. A worker tick watches the live ticket types: once any of them is on sale, each
 * person waiting gets ONE notice and their row is marked. Because the tick reads the ticket types as they are now,
 * an organizer moving the sale date simply moves the email.
 */
const MAX_EVENTS_PER_TICK = 50;
const MAX_NOTICES_PER_EVENT = 500;

export class SaleAlertError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Ticket types on sale at `now`: active, and inside their sale window. */
const onSaleWhere = (now: Date): Prisma.EventTicketTypeWhereInput => ({
  status: "ACTIVE",
  OR: [{ saleStartsAt: null }, { saleStartsAt: { lte: now } }],
  AND: [{ OR: [{ saleEndsAt: null }, { saleEndsAt: { gt: now } }] }],
});

/** An event visitors can see, with ticketing on, that has not ended. */
const openEventWhere = (now: Date): Prisma.EventWhereInput => ({
  status: "PUBLISHED",
  visibility: "public",
  archivedAt: null,
  moderationHeldAt: null,
  moduleEnablements: { some: { moduleType: "TICKETING", enabled: true } },
  OR: [{ endDate: null }, { endDate: { gte: new Date(now.toISOString().slice(0, 10)) } }],
});

/** Where the event's ticket sales stand: on sale now, opening at a set time, or neither. */
export async function saleState(eventId: string, now = new Date()): Promise<"on_sale" | "soon" | "none"> {
  const [open, upcoming] = await Promise.all([
    prisma.eventTicketType.count({ where: { eventId, ...onSaleWhere(now) } }),
    prisma.eventTicketType.count({ where: { eventId, status: "ACTIVE", saleStartsAt: { gt: now } } }),
  ]);
  if (open > 0) return "on_sale";
  return upcoming > 0 ? "soon" : "none";
}

async function assertOpenEvent(eventId: string, now: Date) {
  const event = await prisma.event.findFirst({ where: { id: eventId, ...openEventWhere(now) }, select: { id: true } });
  if (!event) throw new SaleAlertError(404, "Event not found");
}

export async function joinSaleAlert(userId: string, eventId: string, now = new Date()) {
  await assertOpenEvent(eventId, now);
  const state = await saleState(eventId, now);
  if (state === "on_sale") throw new SaleAlertError(409, "Tickets are already on sale. You can book them now.");
  if (state === "none") throw new SaleAlertError(409, "This event has no ticket sale date yet.");
  // Asking again after a notice (the organizer closed and reopened sales) starts a fresh wait.
  await prisma.eventSaleAlert.upsert({
    where: { eventId_userId: { eventId, userId } },
    create: { eventId, userId },
    update: { notifiedAt: null },
  });
  return { on: true };
}

export async function leaveSaleAlert(userId: string, eventId: string) {
  await prisma.eventSaleAlert.deleteMany({ where: { eventId, userId } });
}

export async function hasSaleAlert(userId: string, eventId: string) {
  const row = await prisma.eventSaleAlert.findUnique({ where: { eventId_userId: { eventId, userId } }, select: { notifiedAt: true } });
  return Boolean(row && !row.notifiedAt);
}

/** How many people are waiting to hear that sales are open, for the organizer. */
export function countSaleAlertsWaiting(eventId: string) {
  return prisma.eventSaleAlert.count({ where: { eventId, notifiedAt: null, user: { suspended: false } } });
}

function priceFromLabel(price: Prisma.Decimal, currency: string) {
  const amount = Number(price);
  if (amount === 0) return "Free tickets";
  const formatted = amount.toLocaleString("en-IN", { maximumFractionDigits: amount % 1 === 0 ? 0 : 2 });
  return currency === "INR" ? `Tickets from ₹${formatted}` : `Tickets from ${currency} ${formatted}`;
}

/** Tells waiting people that an event's tickets are on sale. Returns how many notices were queued. */
export async function runSaleAlertTick(now = new Date()): Promise<number> {
  const pending = await prisma.eventSaleAlert.findMany({
    where: { notifiedAt: null },
    distinct: ["eventId"],
    select: { eventId: true },
    take: MAX_EVENTS_PER_TICK,
  });
  let queued = 0;
  for (const { eventId } of pending) {
    const event = await prisma.event.findFirst({ where: { id: eventId, ...openEventWhere(now) }, select: { id: true, title: true } });
    if (!event) {
      // Ended, cancelled, unpublished or deleted: there is no sale left to wait for.
      const gone = await prisma.event.count({ where: { id: eventId, OR: [{ status: { in: ["CANCELLED", "COMPLETED"] } }, { archivedAt: { not: null } }, { endDate: { lt: new Date(now.toISOString().slice(0, 10)) } }] } });
      if (gone > 0) await prisma.eventSaleAlert.deleteMany({ where: { eventId, notifiedAt: null } });
      continue;
    }
    const cheapest = await prisma.eventTicketType.findFirst({
      where: { eventId, ...onSaleWhere(now) },
      orderBy: { price: "asc" },
      select: { price: true, currency: true },
    });
    if (!cheapest) continue;

    const waiting = await prisma.eventSaleAlert.findMany({
      where: { eventId, notifiedAt: null, user: { suspended: false } },
      orderBy: { createdAt: "asc" },
      take: MAX_NOTICES_PER_EVENT,
      select: { id: true, userId: true },
    });
    for (const entry of waiting) {
      // Claim the row first so two workers never tell the same person twice.
      const claimed = await prisma.eventSaleAlert.updateMany({ where: { id: entry.id, notifiedAt: null }, data: { notifiedAt: now } });
      if (claimed.count === 0) continue;
      const key = `sales-open:${entry.id}:${now.getTime()}`;
      const result = await enqueueNotificationIntent({
        eventKey: key,
        idempotencyKey: key,
        eventType: "EVENT_SALES_OPEN",
        entityType: "Event",
        entityId: eventId,
        payload: {
          userId: entry.userId,
          eventId,
          eventTitle: event.title,
          priceFrom: priceFromLabel(cheapest.price, cheapest.currency),
          actionUrl: `/event/${eventId}#tickets`,
        },
      });
      if (result.created) queued += 1;
    }
  }
  return queued;
}
