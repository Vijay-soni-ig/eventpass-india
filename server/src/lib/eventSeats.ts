import { Prisma, type EventSeatLayout } from "@prisma/client";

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
  SEAT_COMPANION_ONLY: "A companion seat is sold together with the wheelchair seat beside it. Choose both seats.",
  SEAT_HOLD_LIMIT: "You are already holding seats of this ticket type in another order. Finish or cancel that order before choosing more seats.",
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
/**
 * A companion seat sits beside a wheelchair seat and is kept for the person who needs it. It can be bought only
 * together with that wheelchair seat, or by the buyer who already holds the wheelchair seat (a live ticket or an
 * unexpired hold of their own). Anyone else gets SEAT_COMPANION_ONLY.
 */
export async function assertCompanionRule(tx: Tx, input: { seatIds: string[]; userId: string; now: Date }) {
  const companions = await tx.eventSeat.findMany({
    where: { id: { in: input.seatIds }, companionOfSeatId: { not: null } },
    select: { companionOfSeatId: true },
  });
  for (const companion of companions) {
    const partnerId = companion.companionOfSeatId!;
    if (input.seatIds.includes(partnerId)) continue;
    const partner = await tx.eventSeat.findUnique({ where: { id: partnerId }, select: { ticketId: true, heldByReservationId: true } });
    const ownsTicket = partner?.ticketId
      ? await tx.eventTicket.count({ where: { id: partner.ticketId, userId: input.userId, status: { in: ["ACTIVE", "USED"] } } })
      : 0;
    const holds = partner?.heldByReservationId
      ? await tx.eventTicketReservation.count({ where: { id: partner.heldByReservationId, userId: input.userId, status: "ACTIVE", expiresAt: { gt: input.now } } })
      : 0;
    if (ownsTicket === 0 && holds === 0) throw new Error("SEAT_COMPANION_ONLY");
  }
}

export async function holdSeats(tx: Tx, input: { eventId: string; ticketTypeId: string; seatIds: string[]; reservationId: string; userId: string; now: Date; maxHeldPerUser: number; byOrganizer?: boolean }) {
  const ids = [...new Set(input.seatIds)];
  if (ids.length !== input.seatIds.length) throw new Error("SEAT_DUPLICATE");
  // One account may not hoard seats by opening many unpaid orders: its unexpired holds of this type, counting
  // these seats, stay within what one order may buy.
  const [{ count: alreadyHeld }] = await tx.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS "count" FROM "event_seats" s
      JOIN "event_ticket_reservations" r ON r."id" = s."heldByReservationId"
     WHERE s."eventTicketTypeId" = ${input.ticketTypeId}
       AND r."userId" = ${input.userId} AND r."id" <> ${input.reservationId}
       AND r."status" = 'ACTIVE' AND r."expiresAt" > ${input.now}`;
  if (alreadyHeld + ids.length > input.maxHeldPerUser) throw new Error("SEAT_HOLD_LIMIT");
  // The organizer decides who sits beside a wheelchair seat; a buyer has to follow the rule.
  if (!input.byOrganizer) await assertCompanionRule(tx, { seatIds: ids, userId: input.userId, now: input.now });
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
  // Lock the held seats before reading them. holdSeats claims a seat with an UPDATE that waits on this lock and
  // then sees the seat taken, so no other buyer can take one of these seats between reading and assigning them.
  await tx.$queryRaw`SELECT "id" FROM "event_seats" WHERE "heldByReservationId" = ${input.reservationId} FOR UPDATE`;
  const held = await tx.eventSeat.findMany({
    where: { heldByReservationId: input.reservationId, eventTicketTypeId: input.ticketTypeId },
    orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }],
  });
  // A ticket type without seats has nothing to assign. A seated one whose hold was lost still gets a replacement seat.
  if (held.length === 0 && (await countSeatsOfType(tx, input.ticketTypeId)) === 0) return { assigned: [], withoutSeat: [] };
  const seats = held.slice(0, input.ticketIds.length);
  const shortBy = input.ticketIds.length - seats.length;
  if (shortBy > 0) {
    const extra = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "event_seats" SET "heldByReservationId" = ${input.reservationId}, "updatedAt" = ${input.now}
       WHERE "id" IN (
         SELECT s."id" FROM "event_seats" s
          WHERE s."eventId" = ${input.eventId} AND s."eventTicketTypeId" = ${input.ticketTypeId} AND s."companionOfSeatId" IS NULL AND ${freeSeatSql(input.now)}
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
    await tx.eventSeat.update({ where: { id: seats[i].id, heldByReservationId: input.reservationId }, data: { ticketId, heldByReservationId: null } });
    await tx.$executeRaw`UPDATE "event_tickets" SET "seat_label" = ${label} WHERE "id" = ${ticketId}`;
    assigned.push({ ticketId, label });
  }
  return { assigned, withoutSeat: input.ticketIds.slice(seats.length) };
}

/** Capacity of a seated ticket type is its seats that are not blocked. */
export async function syncSeatCapacity(tx: Tx, ticketTypeId: string, maxPerOrder: number) {
  const open = await tx.eventSeat.count({ where: { eventTicketTypeId: ticketTypeId, blocked: false } });
  if (open > 0) await tx.eventTicketType.update({ where: { id: ticketTypeId }, data: { capacity: open, maxPerOrder: Math.min(maxPerOrder, open) } });
  return open;
}

export type SeatState = "available" | "taken" | "blocked";

/** Every seat of an event with whether it can be bought right now. Never says who holds or owns a seat. */
export async function seatMapForEvent(db: Tx | typeof import("./prisma").prisma, eventId: string, now: Date) {
  const rows = await db.$queryRaw<Array<{
    id: string; eventTicketTypeId: string; section: string; row: string; number: string; position: number; x: number | null; y: number | null;
    accessible: boolean; blocked: boolean; limitedView: boolean; free: boolean; companionOfSeatId: string | null;
  }>>`
    SELECT s."id", s."eventTicketTypeId", s."section", s."row", s."number", s."position", s."x", s."y", s."accessible", s."blocked", s."limitedView", s."companionOfSeatId",
           (${freeSeatSql(now)}) AS "free"
      FROM "event_seats" s
     WHERE s."eventId" = ${eventId}
     ORDER BY s."section", s."row", s."position", s."id"`;
  return rows.map((seat) => ({
    id: seat.id,
    ticketTypeId: seat.eventTicketTypeId,
    section: seat.section,
    row: seat.row,
    number: seat.number,
    position: seat.position,
    x: seat.x,
    y: seat.y,
    accessible: seat.accessible,
    companionOf: seat.companionOfSeatId,
    limitedView: seat.limitedView,
    state: (seat.blocked ? "blocked" : seat.free ? "available" : "taken") as SeatState,
  }));
}

export interface SeatRowSpec { row: string; count: number; startNumber?: number }

/** How a section is drawn on the hall map. Units are map units; a seat is about 28 units wide. */
export interface SeatGeometry {
  /** Middle of the first row. */
  originX: number;
  originY: number;
  seatGap: number;
  rowGap: number;
  /** How far the ends of a row bend towards the stage, in map units (0 = straight). */
  curve: number;
  /** An aisle after this many seats from the left edge of each row. */
  aisleAfter: number[];
  aisleWidth: number;
}

export const DEFAULT_GEOMETRY = { seatGap: 36, rowGap: 44, curve: 0, aisleAfter: [] as number[], aisleWidth: 28 };
export const DEFAULT_CANVAS_WIDTH = 1000;

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Builds the seats of one section with their place on the map: each row has its label and how many seats, numbered
 * from startNumber (default 1), centred on originX, rows stacked downwards from originY. An aisle leaves a gap in the
 * drawing and skips one `position` number, so a group is never "together" across an aisle.
 */
export function expandSeatRows(section: string, rows: SeatRowSpec[], geometry?: SeatGeometry) {
  const seats: Array<{ section: string; row: string; number: string; position: number; x: number | null; y: number | null }> = [];
  rows.forEach((spec, rowIndex) => {
    const start = spec.startNumber ?? 1;
    const aisles = geometry ? [...new Set(geometry.aisleAfter.filter((after) => after > 0 && after < spec.count))].sort((a, b) => a - b) : [];
    const width = geometry ? (spec.count - 1) * geometry.seatGap + aisles.length * geometry.aisleWidth : 0;
    const half = Math.max(width / 2, 1);
    for (let i = 0; i < spec.count; i += 1) {
      const aislesBefore = aisles.filter((after) => after <= i).length;
      let x: number | null = null;
      let y: number | null = null;
      if (geometry) {
        x = geometry.originX - width / 2 + i * geometry.seatGap + aislesBefore * geometry.aisleWidth;
        const offset = (x - geometry.originX) / half;
        y = geometry.originY + rowIndex * geometry.rowGap - geometry.curve * offset * offset;
      }
      seats.push({ section, row: spec.row, number: String(start + i), position: i + aislesBefore, x: x === null ? null : round1(x), y: y === null ? null : round1(y) });
    }
  });
  return seats;
}

/** Heights of one section in metres: the floor of its row nearest the stage, and how much each row behind it rises. */
export interface SectionHeight { floor: number; step: number }

/** Something that can stand between a seat and the stage. Its place (the middle) and size are in map units, its turn in degrees clockwise, its heights in metres. */
export interface HallObstacle { id: string; kind: "pillar" | "rail" | "wall"; x: number; y: number; width: number; depth: number; turn: number; bottom: number; height: number }

/** A photo of the view, taken from a row (or from somewhere in a section, when no row is named). */
export interface SeatPhoto { id: string; section: string; row: string | null; url: string; aspect: number }

/** What a visitor's map and seat view are drawn from. */
export interface SeatLayoutView {
  stageLabel: string; stageX: number; stageY: number; stageWidth: number; stageHeight: number;
  seatViewEnabled: boolean;
  stageElevation: number;
  stageWidthMetres: number | null;
  sectionHeights: Record<string, SectionHeight>;
  obstacles: HallObstacle[];
  photos: SeatPhoto[];
}
/** The organizer also sees the hall's own seating plan under the seats. */
export interface OrganizerSeatLayout extends SeatLayoutView {
  plan: { url: string; x: number; y: number; width: number; aspect: number; opacity: number } | null;
}
export const DEFAULT_LAYOUT: SeatLayoutView = {
  stageLabel: "Stage", stageX: 350, stageY: 20, stageWidth: 300, stageHeight: 60,
  seatViewEnabled: false, stageElevation: 1, stageWidthMetres: null, sectionHeights: {},
  obstacles: [], photos: [],
};

export function layoutView(row: EventSeatLayout): SeatLayoutView {
  return {
    stageLabel: row.stageLabel, stageX: row.stageX, stageY: row.stageY, stageWidth: row.stageWidth, stageHeight: row.stageHeight,
    seatViewEnabled: row.seatViewEnabled, stageElevation: row.stageElevation, stageWidthMetres: row.stageWidthMetres,
    sectionHeights: row.sectionHeights as unknown as Record<string, SectionHeight>,
    obstacles: row.obstacles as unknown as HallObstacle[],
    photos: row.photos as unknown as SeatPhoto[],
  };
}

export async function seatLayoutForEvent(db: Tx | typeof import("./prisma").prisma, eventId: string): Promise<SeatLayoutView> {
  const row = await db.eventSeatLayout.findUnique({ where: { eventId } });
  if (!row) return DEFAULT_LAYOUT;
  // Pillars and photos belong to the view from the seat; what is still being prepared stays with the organizer.
  return row.seatViewEnabled ? layoutView(row) : { ...layoutView(row), obstacles: [], photos: [] };
}

export async function organizerSeatLayout(db: Tx, eventId: string): Promise<OrganizerSeatLayout> {
  const row = await db.eventSeatLayout.findUnique({ where: { eventId } });
  if (!row) return { ...DEFAULT_LAYOUT, plan: null };
  const plan = row.planUrl ? { url: row.planUrl, x: row.planX, y: row.planY, width: row.planWidth, aspect: row.planAspect, opacity: row.planOpacity } : null;
  return { ...layoutView(row), plan };
}

/**
 * Copies the hall of one event into a new copy of it: the stage, heights, pillars, photos, seating plan and every seat of the ticket types
 * in `typeIds` (old id to new id). Seats off sale and limited-view marks come along; tickets and holds do not, so every
 * other seat of the copy is free.
 */
export async function copyHallInTx(tx: Tx, sourceEventId: string, newEventId: string, typeIds: Map<string, string>) {
  const layout = await tx.eventSeatLayout.findUnique({ where: { eventId: sourceEventId } });
  if (layout) {
    const { id: _id, eventId: _eventId, createdAt: _createdAt, updatedAt: _updatedAt, sectionHeights, obstacles, photos, ...rest } = layout;
    await tx.eventSeatLayout.create({
      data: {
        ...rest, eventId: newEventId,
        sectionHeights: sectionHeights as Prisma.InputJsonValue, obstacles: obstacles as Prisma.InputJsonValue, photos: photos as Prisma.InputJsonValue,
      },
    });
  }
  if (typeIds.size === 0) return;
  const types = Prisma.join([...typeIds].map(([from, to]) => Prisma.sql`(${from}, ${to})`));
  await tx.$executeRaw`
    WITH types("from", "to") AS (VALUES ${types}),
    ids AS MATERIALIZED (
      SELECT s."id" AS "from", gen_random_uuid()::text AS "to" FROM "event_seats" s
       WHERE s."eventId" = ${sourceEventId} AND s."eventTicketTypeId" IN (SELECT "from" FROM types))
    INSERT INTO "event_seats" ("id", "eventId", "eventTicketTypeId", "section", "row", "number", "position", "x", "y", "accessible", "blocked", "limitedView", "companionOfSeatId", "updatedAt")
    SELECT ids."to", ${newEventId}, types."to", s."section", s."row", s."number", s."position", s."x", s."y", s."accessible", s."blocked", s."limitedView", partner."to", NOW()
      FROM "event_seats" s
      JOIN ids ON ids."from" = s."id"
      JOIN types ON types."from" = s."eventTicketTypeId"
      LEFT JOIN ids partner ON partner."from" = s."companionOfSeatId"`;
}

/** The first free y below everything already on the map, so a new section does not land on top of another. */
export async function nextSectionOrigin(tx: Tx, eventId: string, layout: SeatLayoutView) {
  const bottom = await tx.eventSeat.aggregate({ where: { eventId, y: { not: null } }, _max: { y: true } });
  const stageBottom = layout.stageY + layout.stageHeight;
  return { originX: DEFAULT_CANVAS_WIDTH / 2, originY: round1(Math.max(stageBottom + 80, (bottom._max.y ?? 0) + 90)) };
}

/** Who sits in which seat of a ticket type, for the organizer's seat map. Only live (ACTIVE or USED) tickets count. */
export async function seatHoldersOfType(tx: Tx, ticketTypeId: string) {
  return tx.$queryRaw<Array<{ seatId: string; ticketId: string; attendeeName: string; ticketCode: string; status: string }>>`
    SELECT s."id" AS "seatId", t."id" AS "ticketId", t."attendee_name" AS "attendeeName", t."ticket_code" AS "ticketCode", t."status"::text AS "status"
      FROM "event_seats" s JOIN "event_tickets" t ON t."id" = s."ticketId"
     WHERE s."eventTicketTypeId" = ${ticketTypeId} AND t."status" IN ('ACTIVE','USED')`;
}

/** The same for every seat of an event, with the ticket type each seat belongs to. */
export async function seatHoldersOfEvent(tx: Tx, eventId: string) {
  return tx.$queryRaw<Array<{ seatId: string; ticketId: string; attendeeName: string; ticketCode: string; status: string }>>`
    SELECT s."id" AS "seatId", t."id" AS "ticketId", t."attendee_name" AS "attendeeName", t."ticket_code" AS "ticketCode", t."status"::text AS "status"
      FROM "event_seats" s JOIN "event_tickets" t ON t."id" = s."ticketId"
     WHERE s."eventId" = ${eventId} AND t."status" IN ('ACTIVE','USED')`;
}

export class SeatMoveError extends Error {
  constructor(readonly code: "TICKET_NOT_FOUND" | "TICKET_NOT_MOVABLE" | "SEAT_NOT_FOUND" | "SEAT_TAKEN" | "SAME_SEAT", message: string) {
    super(message);
  }
}

/**
 * Moves one live ticket to another free seat of the same ticket type. The ticket, its QR code and its price stay
 * the same; only the seat changes. A ticket already used at the door cannot be moved. The caller holds the Event lock.
 */
export async function moveTicketSeat(tx: Tx, input: { eventId: string; ticketTypeId: string; ticketId: string; seatId: string; now: Date }) {
  const ticket = await tx.eventTicket.findFirst({
    where: { id: input.ticketId, eventId: input.eventId, eventTicketTypeId: input.ticketTypeId },
    select: { id: true, status: true, userId: true, attendeeName: true },
  });
  if (!ticket) throw new SeatMoveError("TICKET_NOT_FOUND", "Ticket not found for this ticket type");
  if (ticket.status !== "ACTIVE") throw new SeatMoveError("TICKET_NOT_MOVABLE", "Only a ticket that has not been used, cancelled or refunded can change seat");
  const current = await tx.eventSeat.findFirst({ where: { ticketId: ticket.id } });
  if (current && current.id === input.seatId) throw new SeatMoveError("SAME_SEAT", "The ticket already has this seat");
  const target = await tx.eventSeat.findFirst({ where: { id: input.seatId, eventId: input.eventId, eventTicketTypeId: input.ticketTypeId } });
  if (!target) throw new SeatMoveError("SEAT_NOT_FOUND", "Seat not found for this ticket type");
  const claimed = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "event_seats" s SET "ticketId" = ${ticket.id}, "heldByReservationId" = NULL, "updatedAt" = ${input.now}
     WHERE s."id" = ${target.id} AND ${freeSeatSql(input.now)}
 RETURNING s."id"`;
  if (claimed.length === 0) throw new SeatMoveError("SEAT_TAKEN", "That seat is taken, held or off sale");
  // Free the seat the ticket left (only if it still points at this ticket).
  if (current) await tx.eventSeat.updateMany({ where: { id: current.id, ticketId: ticket.id }, data: { ticketId: null } });
  const label = seatLabel(target);
  await tx.$executeRaw`UPDATE "event_tickets" SET "seat_label" = ${label}, "updated_at" = ${input.now} WHERE "id" = ${ticket.id}`;
  return { ticketId: ticket.id, userId: ticket.userId, label, previous: current ? seatLabel(current) : null };
}
