import { Prisma } from "@prisma/client";
import { freeSeatSql, seatLabel } from "./eventSeats";
import { takeBackKeptSeats } from "./keptBackSeats";

type Tx = Prisma.TransactionClient;

export type SeatMoveCode = "TICKET_NOT_FOUND" | "TICKET_NOT_MOVABLE" | "TICKET_BUSY" | "SEAT_NOT_FOUND" | "SEAT_TAKEN" | "SEAT_DUPLICATE" | "SAME_SEAT" | "SEAT_COMPANION_ONLY" | "SEAT_COMPANION_LEFT";

export class SeatMoveError extends Error {
  constructor(readonly code: SeatMoveCode, message: string) {
    super(message);
  }
}

export interface MovedTicket { ticketId: string; userId: string; label: string; previous: string | null }

/**
 * Moves live tickets to other seats of their ticket type: all of them or none, so tickets may also swap seats. A ticket
 * keeps its QR code and its price. A used, cancelled or refunded ticket stays where it is. The caller holds the Event lock.
 */
export async function moveTicketSeats(tx: Tx, input: {
  eventId: string;
  ticketTypeId: string;
  moves: Array<{ ticketId: string; seatId: string }>;
  now: Date;
  /** Set when the holder moves their own tickets: wheelchair seats and companion seats then stay together. */
  holderUserId?: string;
}): Promise<MovedTicket[]> {
  const ticketIds = input.moves.map((move) => move.ticketId);
  const seatIds = input.moves.map((move) => move.seatId);
  if (new Set(ticketIds).size !== ticketIds.length || new Set(seatIds).size !== seatIds.length) throw new SeatMoveError("SEAT_DUPLICATE", "The same ticket or seat was chosen twice");

  const tickets = await tx.eventTicket.findMany({
    where: { id: { in: ticketIds }, eventId: input.eventId, eventTicketTypeId: input.ticketTypeId, ...(input.holderUserId ? { userId: input.holderUserId } : {}) },
    select: { id: true, eventTicketOrderId: true },
  });
  if (tickets.length !== ticketIds.length) throw new SeatMoveError("TICKET_NOT_FOUND", "Ticket not found for this ticket type");
  // The door locks a ticket before the event. Waiting here for a ticket that is being scanned could make both wait for ever.
  const locked = await tx.$queryRaw<Array<{ id: string; status: string; userId: string }>>`
    SELECT "id", "status"::text AS "status", "user_id" AS "userId" FROM "event_tickets" WHERE "id" IN (${Prisma.join(ticketIds)}) ORDER BY "id" FOR UPDATE SKIP LOCKED`;
  if (locked.length !== ticketIds.length) throw new SeatMoveError("TICKET_BUSY", "This ticket is being used at this moment. Please try again.");
  if (locked.some((ticket) => ticket.status !== "ACTIVE")) throw new SeatMoveError("TICKET_NOT_MOVABLE", "Only a ticket that has not been used, cancelled or refunded can change seat");
  if (input.holderUserId && locked.some((ticket) => ticket.userId !== input.holderUserId)) throw new SeatMoveError("TICKET_NOT_FOUND", "Ticket not found for this ticket type");

  // A payment that settles at this moment puts its ticket in a seat without the Event lock. Wait for it here, in a
  // statement of its own: the UPDATE below then sees that ticket. Inside one statement it would only see the hold that ran out.
  await tx.$queryRaw`SELECT "id" FROM "event_seats" WHERE "id" IN (${Prisma.join(seatIds)}) OR "ticketId" IN (${Prisma.join(ticketIds)}) ORDER BY "id" FOR UPDATE`;
  const [current, targets] = await Promise.all([
    tx.eventSeat.findMany({ where: { ticketId: { in: ticketIds } } }),
    tx.eventSeat.findMany({ where: { id: { in: seatIds }, eventId: input.eventId, eventTicketTypeId: input.ticketTypeId } }),
  ]);
  if (targets.length !== seatIds.length) throw new SeatMoveError("SEAT_NOT_FOUND", "Seat not found for this ticket type");
  const seatOf = new Map(current.map((seat) => [seat.ticketId!, seat]));
  const targetById = new Map(targets.map((seat) => [seat.id, seat]));
  const moving = input.moves.filter((move) => seatOf.get(move.ticketId)?.id !== move.seatId);
  if (moving.length === 0) throw new SeatMoveError("SAME_SEAT", ticketIds.length === 1 ? "The ticket already has this seat" : "The tickets already have these seats");

  const leaving = moving.flatMap((move) => seatOf.get(move.ticketId) ?? []);
  const wanted = new Set(seatIds);
  const vacated = leaving.filter((seat) => !wanted.has(seat.id));
  // A seat the counter took from the ones kept off sale goes off sale again, and doesn't come up for sale online.
  for (const orderId of new Set(tickets.map((ticket) => ticket.eventTicketOrderId))) {
    await takeBackKeptSeats(tx, orderId, tickets.filter((ticket) => ticket.eventTicketOrderId === orderId && vacated.some((seat) => seat.ticketId === ticket.id)).map((ticket) => ticket.id));
  }
  if (leaving.length > 0) await tx.eventSeat.updateMany({ where: { id: { in: leaving.map((seat) => seat.id) }, ticketId: { in: ticketIds } }, data: { ticketId: null } });

  const claimed = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "event_seats" s SET "ticketId" = move."ticketId", "heldByReservationId" = NULL, "groupId" = NULL, "updatedAt" = ${input.now}
      FROM UNNEST(${moving.map((move) => move.seatId)}::text[], ${moving.map((move) => move.ticketId)}::text[]) AS move("seatId", "ticketId")
     WHERE s."id" = move."seatId" AND ${freeSeatSql(input.now)}
 RETURNING s."id"`;
  if (claimed.length !== moving.length) throw new SeatMoveError("SEAT_TAKEN", moving.length === 1 ? "That seat is taken, held or off sale" : "One of these seats is taken, held or off sale");
  if (input.holderUserId) await assertCompanionsTogether(tx, input.holderUserId, targets, vacated.map((seat) => seat.id));

  const moved: MovedTicket[] = [];
  for (const move of moving) {
    const label = seatLabel(targetById.get(move.seatId)!);
    const from = seatOf.get(move.ticketId);
    await tx.$executeRaw`UPDATE "event_tickets" SET "seat_label" = ${label}, "updated_at" = ${input.now} WHERE "id" = ${move.ticketId}`;
    moved.push({ ticketId: move.ticketId, userId: locked.find((ticket) => ticket.id === move.ticketId)!.userId, label, previous: from ? seatLabel(from) : null });
  }
  return moved;
}

/** Looked at after the move: a companion seat is only for the person who also has the wheelchair seat beside it. */
async function assertCompanionsTogether(tx: Tx, userId: string, targets: Array<{ companionOfSeatId: string | null }>, vacatedIds: string[]) {
  const mine = (where: Prisma.EventSeatWhereInput) => tx.eventSeat.count({ where: { ...where, ticket: { userId, status: { in: ["ACTIVE", "USED"] } } } });
  const partners = [...new Set(targets.flatMap((seat) => seat.companionOfSeatId ?? []))];
  if (partners.length > 0 && (await mine({ id: { in: partners } })) !== partners.length) {
    throw new SeatMoveError("SEAT_COMPANION_ONLY", "A companion seat goes with the wheelchair seat beside it. Choose the wheelchair seat too.");
  }
  if (vacatedIds.length > 0 && (await mine({ companionOfSeatId: { in: vacatedIds } })) > 0) {
    throw new SeatMoveError("SEAT_COMPANION_LEFT", "You also have the companion seat beside this wheelchair seat. Move both tickets together.");
  }
}

/** The organizer moves one ticket. They decide who sits beside a wheelchair seat. */
export async function moveTicketSeat(tx: Tx, input: { eventId: string; ticketTypeId: string; ticketId: string; seatId: string; now: Date }) {
  const [moved] = await moveTicketSeats(tx, { eventId: input.eventId, ticketTypeId: input.ticketTypeId, moves: [{ ticketId: input.ticketId, seatId: input.seatId }], now: input.now });
  return moved;
}
