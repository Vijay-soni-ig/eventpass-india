import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { DEFAULT_SEAT_RULES, seatLayoutForEvent, seatMapForEvent } from "./eventSeats";
import { eventHasEnded } from "./eventLifecycle";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { eventStartInstant } from "./refundWindow";
import { moveTicketSeats } from "./ticketSeatMoves";

/** Why a holder can't change the seat of this ticket now. Each has its own sentence on the ticket page. */
export type SeatChangeRefusal = "OFF" | "USED" | "NOT_ACTIVE" | "REFUND_WAITING" | "EVENT_OVER" | "TOO_LATE";

export const SEAT_CHANGE_REFUSALS: Record<SeatChangeRefusal, string> = {
  OFF: "The organizer doesn't take seat changes online for this event. Contact them if you need another seat.",
  USED: "This ticket was already used at the door, so its seat can't be changed.",
  NOT_ACTIVE: "This ticket no longer counts, so its seat can't be changed.",
  REFUND_WAITING: "You asked for a refund of this ticket. Its seat stays as it is until the organizer decides.",
  EVENT_OVER: "This event is over or cancelled, so seats can't be changed.",
  TOO_LATE: "The time to change seats for this event is over.",
};

export class SeatChangeError extends Error {
  constructor(readonly code: SeatChangeRefusal | "NOT_FOUND") {
    super(code);
  }
}

const TICKET = {
  id: true, userId: true, status: true, eventId: true, eventTicketTypeId: true, eventTicketOrderId: true, seatLabel: true,
  refundRequests: { where: { status: "PENDING" }, select: { id: true }, take: 1 },
  event: {
    select: {
      id: true, title: true, status: true, archivedAt: true, startDate: true, endDate: true, startTime: true, timezone: true,
      seatLayout: { select: { seatChangesAllowed: true, seatChangeCutoffHours: true } },
    },
  },
} satisfies Prisma.EventTicketSelect;

type TicketRow = Prisma.EventTicketGetPayload<{ select: typeof TICKET }>;

/** The moment seat changes stop, or null for an event without a date. */
function closesAt(event: TicketRow["event"]) {
  const start = eventStartInstant(event);
  const hours = event.seatLayout?.seatChangeCutoffHours ?? DEFAULT_SEAT_RULES.seatChangeCutoffHours;
  return start && new Date(start.getTime() - hours * 60 * 60_000);
}

function refusalOf(ticket: TicketRow, now: Date): SeatChangeRefusal | null {
  const { event } = ticket;
  if (ticket.status === "USED") return "USED";
  if (ticket.status !== "ACTIVE") return "NOT_ACTIVE";
  if (event.archivedAt || event.status === "CANCELLED" || eventHasEnded(event, now)) return "EVENT_OVER";
  if (!(event.seatLayout?.seatChangesAllowed ?? DEFAULT_SEAT_RULES.seatChangesAllowed)) return "OFF";
  if (ticket.refundRequests.length > 0) return "REFUND_WAITING";
  const until = closesAt(event);
  return until && now >= until ? "TOO_LATE" : null;
}

/** Whether the holder can change the seat of this ticket now; null for a ticket of a type without seats, or not theirs. */
export async function seatChangeOffer(ticketId: string, userId: string, now = new Date()) {
  const ticket = await prisma.eventTicket.findFirst({ where: { id: ticketId, userId }, select: TICKET });
  if (!ticket || (await prisma.eventSeat.count({ where: { eventTicketTypeId: ticket.eventTicketTypeId } })) === 0) return null;
  const refusal = refusalOf(ticket, now);
  return { ticket, allowed: refusal === null, refusal, message: refusal && SEAT_CHANGE_REFUSALS[refusal], closesAt: closesAt(ticket.event) };
}

/** Everything the page needs to choose another seat: the hall, and the tickets of the same booking that can move together. */
export async function seatChangeHall(ticketId: string, userId: string, now = new Date()) {
  const offer = await seatChangeOffer(ticketId, userId, now);
  if (!offer) return null;
  const { ticket, ...answer } = offer;
  const [siblings, seats, layout, type] = await Promise.all([
    prisma.eventTicket.findMany({
      where: { eventTicketOrderId: ticket.eventTicketOrderId, eventTicketTypeId: ticket.eventTicketTypeId, userId, status: "ACTIVE", refundRequests: { none: { status: "PENDING" } } },
      select: { id: true, attendeeName: true, seatLabel: true, seats: { select: { id: true, section: true, row: true, position: true } } },
    }),
    seatMapForEvent(prisma, ticket.eventId, now),
    seatLayoutForEvent(prisma, ticket.eventId),
    prisma.eventTicketType.findUniqueOrThrow({ where: { id: ticket.eventTicketTypeId }, select: { id: true, name: true } }),
  ]);
  const place = (one: (typeof siblings)[number]) => { const seat = one.seats[0]; return seat ? `${seat.section}|${seat.row}|${String(seat.position).padStart(5, "0")}` : "~"; };
  return {
    ...answer,
    eventId: ticket.eventId,
    eventTitle: ticket.event.title,
    ticketType: type,
    tickets: siblings.sort((a, b) => place(a).localeCompare(place(b))).map((one) => ({ id: one.id, attendeeName: one.attendeeName, seatLabel: one.seatLabel, seatId: one.seats[0]?.id ?? null })),
    seats,
    layout,
  };
}

/** The holder moves their own tickets. Checked again under the Event lock, so the organizer's rules hold to the second. */
export async function changeSeats(ticketId: string, userId: string, moves: Array<{ ticketId: string; seatId: string }>) {
  const scope = await prisma.eventTicket.findFirst({ where: { id: ticketId, userId }, select: { eventId: true } });
  if (!scope) throw new SeatChangeError("NOT_FOUND");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT /* seat-change */ "id" FROM "events" WHERE "id" = ${scope.eventId} FOR UPDATE`;
    const now = new Date();
    const tickets = await tx.eventTicket.findMany({ where: { id: { in: [ticketId, ...moves.map((move) => move.ticketId)] }, userId }, select: TICKET });
    const opened = tickets.find((ticket) => ticket.id === ticketId);
    if (!opened || moves.some((move) => !tickets.some((ticket) => ticket.id === move.ticketId && ticket.eventTicketOrderId === opened.eventTicketOrderId))) throw new SeatChangeError("NOT_FOUND");
    for (const ticket of tickets) {
      const refusal = refusalOf(ticket, now);
      if (refusal) throw new SeatChangeError(refusal);
    }
    const moved = await moveTicketSeats(tx, { eventId: opened.eventId, ticketTypeId: opened.eventTicketTypeId, moves, now, holderUserId: userId });
    // One notice for the whole change, however many tickets moved.
    const first = moved.find((one) => one.ticketId === ticketId) ?? moved[0];
    const key = `event-seat-changed:${first.ticketId}:${now.getTime()}`;
    await enqueueNotificationIntent({
      eventKey: key,
      idempotencyKey: key,
      eventType: "EVENT_SEAT_CHANGED",
      entityType: "EventTicket",
      entityId: first.ticketId,
      payload: { userId, eventId: opened.eventId, eventTitle: opened.event.title, seatLabel: moved.map((one) => one.label).join("; "), byHolder: "yes", actionUrl: `/my-tickets/event/${first.ticketId}` },
      actorUserId: userId,
    }, tx);
    return { eventId: opened.eventId, moved };
  });
}
