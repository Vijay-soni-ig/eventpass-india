import type { Prisma } from "@prisma/client";
import { isAfterLastDay, localDay } from "./eventDays";
import { eventHasEnded } from "./eventLifecycle";
import { getTicketInventoryUsage } from "./ticketInventory";

/** How long a ticket hold keeps its stock while the visitor pays. */
export const RESERVATION_TTL_MINUTES = 10;

export function isWithinSaleWindow(ticket: { status: string; saleStartsAt: Date | null; saleEndsAt: Date | null }, now = Date.now()) {
  if (ticket.status !== "ACTIVE") return false;
  if (ticket.saleStartsAt && ticket.saleStartsAt.getTime() > now) return false;
  if (ticket.saleEndsAt && ticket.saleEndsAt.getTime() <= now) return false;
  return true;
}

/**
 * Loads a ticket type for a hold. The caller must already hold the Event row
 * lock and this ticket type's row lock (lock order: organizer, Event, ticket
 * types in id order, registration). Expired holds of this type are released
 * first so they stop consuming stock.
 */
export async function loadTicketTypeForHold(tx: Prisma.TransactionClient, ticketTypeId: string, eventId: string, now: Date) {
  await tx.eventTicketReservation.updateMany({ where: { eventTicketTypeId: ticketTypeId, status: "ACTIVE", expiresAt: { lte: now } }, data: { status: "EXPIRED" } });
  return tx.eventTicketType.findFirst({
    where: { id: ticketTypeId, eventId },
    include: { legacyTicketType: { select: { exhibitionId: true } }, event: { select: { id: true, eventType: true, status: true, visibility: true, archivedAt: true, startDate: true, endDate: true, timezone: true, exhibition: true, moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } } } } },
  });
}

export type TicketTypeForHold = NonNullable<Awaited<ReturnType<typeof loadTicketTypeForHold>>>;

/**
 * Checks that this ticket type can be sold now in this quantity: the event is
 * live, ticketing is on, the visit date fits an Exhibition, the sale window is
 * open and the per-order limit holds. Throws one of TICKET_HOLD_ERRORS' codes.
 */
export function assertTicketTypeSellable(ticket: TicketTypeForHold | null, request: { quantity: number; visitDate?: string }, now: Date): asserts ticket is TicketTypeForHold {
  const linkedExhibition = ticket?.event.exhibition ?? null;
  // An Exhibition's tickets are sold through the Event checkout once the Event, the live public Exhibition and
  // the ticket type's legacy mapping all agree.
  const linkedExhibitionReservationsEnabled = !linkedExhibition || (
    ticket?.event.eventType === "EXHIBITION" &&
    linkedExhibition.eventId === ticket?.event.id &&
    ticket?.legacyTicketTypeId != null &&
    ticket?.legacyTicketType?.exhibitionId === linkedExhibition.id &&
    linkedExhibition.status === "live" &&
    linkedExhibition.visibility === "public"
  );
  if (!ticket || ticket.event.archivedAt || !linkedExhibitionReservationsEnabled || ticket.event.status !== "PUBLISHED" || ticket.event.visibility !== "public") throw new Error("TICKET_NOT_AVAILABLE");
  if (ticket.event.moduleEnablements.length === 0) throw new Error("TICKETING_DISABLED");
  if (linkedExhibition && !ticket.allDays && !request.visitDate) throw new Error("VISIT_DATE_REQUIRED");
  if (linkedExhibition && !ticket.allDays && request.visitDate) {
    const startDate = ticket.event.startDate?.toISOString().slice(0, 10);
    const endDate = ticket.event.endDate?.toISOString().slice(0, 10);
    if ((startDate && request.visitDate < startDate) || (endDate && request.visitDate > endDate)) {
      throw new Error("VISIT_DATE_OUT_OF_RANGE");
    }
    // A day that is over where the event takes place: the door would never accept this ticket.
    if (request.visitDate < localDay(now, ticket.event.timezone) && !isAfterLastDay(ticket.event.endDate, now, ticket.event.timezone)) {
      throw new Error("VISIT_DATE_OUT_OF_RANGE");
    }
  }
  const lastDay = ticket.event.endDate ?? ticket.event.startDate;
  if (eventHasEnded(ticket.event, now) || (lastDay && isAfterLastDay(lastDay, now, ticket.event.timezone))) throw new Error("EVENT_ENDED");
  if (!isWithinSaleWindow(ticket, now.getTime())) throw new Error("SALE_CLOSED");
  if (request.quantity > ticket.maxPerOrder) throw new Error("MAX_PER_ORDER");
}

/** The day a ticket is held for: none for one that is good on every day, whatever day the request carries. */
export const heldVisitDate = (ticket: { allDays: boolean }, visitDate: string | null | undefined): Date | null =>
  visitDate && !ticket.allDays ? new Date(`${visitDate}T00:00:00.000Z`) : null;

/** Whether a stored hold is for the day a repeated request asks for. */
export const sameVisitDate = (held: { visitDate: Date | null; eventTicketType: { allDays: boolean } }, visitDate: string | undefined): boolean =>
  held.visitDate ? held.visitDate.toISOString().slice(0, 10) === visitDate : !visitDate || held.eventTicketType.allDays;

/** Checks there is stock left of this type and the buyer stays within its per-attendee limit. */
export async function assertStockAndAttendeeLimit(tx: Prisma.TransactionClient, ticket: TicketTypeForHold, userId: string, quantity: number, now: Date, groupId: string | null = null) {
  const usage = await getTicketInventoryUsage(tx, {
    legacyTicketTypeId: ticket.legacyTicketTypeId,
    eventTicketTypeId: ticket.id,
  }, now, groupId);
  const remaining = ticket.capacity - usage.totalConsumedQuantity;
  if (quantity > remaining) throw new HoldStockError(ticket.id, ticket.name, Math.max(0, remaining));
  if (ticket.maxPerAttendee !== null) {
    const [attendeeActive, attendeePaid] = await Promise.all([
      tx.eventTicketReservation.aggregate({ where: { eventTicketTypeId: ticket.id, userId, status: "ACTIVE", expiresAt: { gt: now } }, _sum: { quantity: true } }),
      tx.eventTicketReservation.aggregate({ where: { eventTicketTypeId: ticket.id, userId, order: { is: { status: "PAID", userId } } }, _sum: { quantity: true } }),
    ]);
    if ((attendeeActive._sum.quantity ?? 0) + (attendeePaid._sum.quantity ?? 0) + quantity > ticket.maxPerAttendee) throw new Error("MAX_PER_ATTENDEE");
  }
}

/** Not enough stock of one ticket type. Its message is "SOLD_OUT", like every other hold error code. */
export class HoldStockError extends Error {
  constructor(readonly ticketTypeId: string, readonly ticketTypeName: string, readonly remaining: number) {
    super("SOLD_OUT");
  }
}

export const TICKET_HOLD_ERRORS: Record<string, { status: number; message: string }> = {
  TICKET_NOT_FOUND: { status: 404, message: "Ticket type not found" },
  TICKET_NOT_AVAILABLE: { status: 404, message: "Ticket type is not available" },
  TICKETING_DISABLED: { status: 409, message: "Ticketing is not enabled for this event" },
  SALE_CLOSED: { status: 409, message: "Ticket sales are not currently open" },
  EVENT_ENDED: { status: 409, message: "This event has ended, so tickets are no longer on sale" },
  MAX_PER_ORDER: { status: 409, message: "Requested quantity exceeds the per-order limit" },
  VISIT_DATE_REQUIRED: { status: 400, message: "Choose a visit date for this Exhibition ticket" },
  VISIT_DATE_OUT_OF_RANGE: { status: 400, message: "Visit date must fall within the Exhibition dates" },
  SOLD_OUT: { status: 409, message: "Not enough tickets available" },
  MAX_PER_ATTENDEE: { status: 409, message: "Attendee ticket limit exceeded" },
  SEATS_REQUIRED: { status: 409, message: "Choose your seats in the basket checkout for this ticket type" },
};
