import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

/** The most seats one event can hold, so a typo cannot create a million rows. */
export const MAX_SEATS_PER_EVENT = 5000;

/**
 * A seat is free when it is not blocked, no live (ACTIVE or USED) ticket sits in it, and no unexpired
 * reservation holds it. Used inside one UPDATE so two buyers can never both win the same seat.
 */
function freeSeatSql(now: Date) {
  return Prisma.sql`s."blocked" = false
    AND (s."ticketId" IS NULL OR NOT EXISTS (
      SELECT 1 FROM "event_tickets" t WHERE t."id" = s."ticketId" AND t."status" IN ('ACTIVE','USED')))
    AND (s."heldByReservationId" IS NULL OR NOT EXISTS (
      SELECT 1 FROM "event_ticket_reservations" r
       WHERE r."id" = s."heldByReservationId" AND r."status" = 'ACTIVE' AND r."expiresAt" > ${now}))`;
}

export const SEAT_ERRORS: Record<string, string> = {
  SEATS_REQUIRED: "Choose your seats for this ticket type",
  SEATS_NOT_ALLOWED: "This ticket type does not have seat selection",
  SEAT_TAKEN: "One of the seats you chose was just taken. Please choose again.",
  SEAT_DUPLICATE: "The same seat was chosen twice",
};

export function seatLabel(seat: { section: string; row: string; number: string }) {
  return `${seat.section}, row ${seat.row}, seat ${seat.number}`;
}

/** How many seats of this ticket type exist. A type with seats can only be bought by choosing seats. */
export async function countSeatsOfType(tx: Tx, ticketTypeId: string) {
  return tx.eventSeat.count({ where: { eventTicketTypeId: ticketTypeId } });
}

/**
 * Holds exactly these seats for a reservation. Every seat must belong to the ticket type and be free,
 * otherwise nothing is held and SEAT_TAKEN is thrown. The caller holds the Event row lock.
 */
export async function holdSeats(tx: Tx, input: { eventId: string; ticketTypeId: string; seatIds: string[]; reservationId: string; now: Date }) {
  const ids = [...new Set(input.seatIds)];
  if (ids.length !== input.seatIds.length) throw new Error("SEAT_DUPLICATE");
  const claimed = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "event_seats" s
       SET "heldByReservationId" = ${input.reservationId}, "updatedAt" = ${input.now}
     WHERE s."id" IN (${Prisma.join(ids)})
       AND s."eventId" = ${input.eventId}
       AND s."eventTicketTypeId" = ${input.ticketTypeId}
       AND ${freeSeatSql(input.now)}
 RETURNING s."id"`;
  if (claimed.length !== ids.length) throw new Error("SEAT_TAKEN");
}

/**
 * Puts the seats held by a paid reservation into the tickets just issued, in seat order. A hold that was lost
 * (payment confirmed after the hold ran out and another buyer took the seat) is replaced by any free seat of the
 * same type. If none is left the ticket stays seatless and its id is returned so the organizer can be told.
 */
export async function assignSeatsToTickets(tx: Tx, input: { reservationId: string; eventId: string; ticketTypeId: string; ticketIds: string[]; now: Date }) {
  if (input.ticketIds.length === 0) return { assigned: [] as Array<{ ticketId: string; label: string }>, withoutSeat: [] as string[] };
  const held = await tx.eventSeat.findMany({
    where: { heldByReservationId: input.reservationId, eventTicketTypeId: input.ticketTypeId },
    orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }],
  });
  if (held.length === 0) return { assigned: [], withoutSeat: [] };
  const seats = held.slice(0, input.ticketIds.length);
  const shortBy = input.ticketIds.length - seats.length;
  if (shortBy > 0) {
    const extra = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "event_seats" SET "heldByReservationId" = ${input.reservationId}, "updatedAt" = ${input.now}
       WHERE "id" IN (
         SELECT s."id" FROM "event_seats" s
          WHERE s."eventId" = ${input.eventId} AND s."eventTicketTypeId" = ${input.ticketTypeId} AND ${freeSeatSql(input.now)}
          ORDER BY s."section", s."row", s."position" LIMIT ${shortBy} FOR UPDATE SKIP LOCKED)
   RETURNING "id"`;
    if (extra.length > 0) {
      const more = await tx.eventSeat.findMany({ where: { id: { in: extra.map((e) => e.id) } }, orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }] });
      seats.push(...more.slice(0, shortBy));
    }
  }
  const assigned: Array<{ ticketId: string; label: string }> = [];
  for (let i = 0; i < seats.length; i += 1) {
    const ticketId = input.ticketIds[i];
    const label = seatLabel(seats[i]);
    await tx.eventSeat.update({ where: { id: seats[i].id }, data: { ticketId, heldByReservationId: null } });
    await tx.$executeRaw`UPDATE "event_tickets" SET "seat_label" = ${label} WHERE "id" = ${ticketId}`;
    assigned.push({ ticketId, label });
  }
  return { assigned, withoutSeat: input.ticketIds.slice(seats.length) };
}

export type SeatState = "available" | "taken" | "blocked";

/** Every seat of an event with whether it can be bought right now. Never says who holds or owns a seat. */
export async function seatMapForEvent(db: Tx | typeof import("./prisma").prisma, eventId: string, now: Date) {
  const rows = await db.$queryRaw<Array<{
    id: string; eventTicketTypeId: string; section: string; row: string; number: string; position: number;
    accessible: boolean; blocked: boolean; free: boolean;
  }>>`
    SELECT s."id", s."eventTicketTypeId", s."section", s."row", s."number", s."position", s."accessible", s."blocked",
           (${freeSeatSql(now)}) AS "free"
      FROM "event_seats" s
     WHERE s."eventId" = ${eventId}
     ORDER BY s."section", s."row", s."position"`;
  return rows.map((seat) => ({
    id: seat.id,
    ticketTypeId: seat.eventTicketTypeId,
    section: seat.section,
    row: seat.row,
    number: seat.number,
    position: seat.position,
    accessible: seat.accessible,
    state: (seat.blocked ? "blocked" : seat.free ? "available" : "taken") as SeatState,
  }));
}

export interface SeatRowSpec { row: string; count: number; startNumber?: number }

/** Builds the seats of one section: each row has its label and how many seats, numbered from startNumber (default 1). */
export function expandSeatRows(section: string, rows: SeatRowSpec[]) {
  const seats: Array<{ section: string; row: string; number: string; position: number }> = [];
  for (const spec of rows) {
    const start = spec.startNumber ?? 1;
    for (let i = 0; i < spec.count; i += 1) seats.push({ section, row: spec.row, number: String(start + i), position: i });
  }
  return seats;
}
