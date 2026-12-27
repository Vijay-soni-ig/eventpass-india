import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { isMultiDayEvent, localDay, localDayRange } from "./eventDays";
import { seatLayoutForEvent, seatMapForEvent } from "./eventSeats";

/**
 * The hall on show day: which seats are taken, and who of them has arrived.
 *
 * An event that runs several days counts arrivals of today, because a ticket comes back every day. Before its first day
 * and after its last one there is no "today", so then everyone who ever arrived counts.
 */
async function arrivalDay(eventId: string, now: Date): Promise<{ from: Date; to: Date } | null> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { startDate: true, endDate: true, timezone: true } });
  if (!event || !isMultiDayEvent(event.startDate, event.endDate)) return null;
  const day = localDay(now, event.timezone);
  const within = day >= event.startDate!.toISOString().slice(0, 10) && day <= event.endDate!.toISOString().slice(0, 10);
  return within ? localDayRange(day, event.timezone) : null;
}

const arrivedSql = (today: { from: Date; to: Date } | null) => today
  ? Prisma.sql`EXISTS (SELECT 1 FROM "event_ticket_check_ins" c WHERE c."event_ticket_id" = t."id" AND c."scanned_at" >= ${today.from} AND c."scanned_at" < ${today.to})`
  : Prisma.sql`t."status" = 'USED'`;

/** What a hall looks like. It changes only when the organizer changes the hall, so a page asks for it once. */
export async function liveHall(eventId: string, now = new Date()) {
  const [event, seats, layout, ticketTypes] = await Promise.all([
    prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { id: true, title: true, status: true } }),
    seatMapForEvent(prisma, eventId, now),
    seatLayoutForEvent(prisma, eventId),
    prisma.eventTicketType.findMany({ where: { eventId }, orderBy: [{ sortOrder: "asc" }, { price: "asc" }, { id: "asc" }], select: { id: true, name: true } }),
  ]);
  return { event, version: hallVersion(seats), seats: seats.map(({ state: _state, ...seat }) => seat), layout, ticketTypes };
}

const hallVersion = (seats: Array<{ id: string }>) => createHash("sha1").update(seats.map((seat) => seat.id).join()).digest("base64url");

export interface LiveHallState {
  /** When this was read, by the server's clock. */
  at: string;
  /** Changes when seats were added or removed: the page then loads the hall again. */
  version: string;
  /** Set when only today's arrivals count. */
  today: boolean;
  /** One letter for each seat, in the order of the hall: x off sale, e empty, s sold but not here yet, i inside. */
  states: string;
  /** Every live ticket by its type. `unseated` are those without a seat on the map, counted in the first two as well. */
  types: Array<{ id: string; tickets: number; arrived: number; unseated: number; unseatedArrived: number }>;
}

async function readState(eventId: string, now: Date): Promise<LiveHallState> {
  const today = await arrivalDay(eventId, now);
  const [seats, types] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string; letter: string }>>`
      SELECT s."id", CASE WHEN t."id" IS NOT NULL THEN CASE WHEN ${arrivedSql(today)} THEN 'i' ELSE 's' END WHEN s."blocked" THEN 'x' ELSE 'e' END AS "letter"
        FROM "event_seats" s
        LEFT JOIN "event_tickets" t ON t."id" = s."ticketId" AND t."status" IN ('ACTIVE', 'USED')
       WHERE s."eventId" = ${eventId}
       ORDER BY s."section", s."row", s."position", s."id"`,
    prisma.$queryRaw<Array<{ id: string; tickets: number; arrived: number; unseated: number; unseatedArrived: number }>>`
      SELECT x."type" AS "id", COUNT(*)::int AS "tickets", COUNT(*) FILTER (WHERE x."arrived")::int AS "arrived",
             COUNT(*) FILTER (WHERE NOT x."seated")::int AS "unseated", COUNT(*) FILTER (WHERE x."arrived" AND NOT x."seated")::int AS "unseatedArrived"
        FROM (SELECT t."event_ticket_type_id" AS "type", ${arrivedSql(today)} AS "arrived",
                     EXISTS (SELECT 1 FROM "event_seats" s WHERE s."ticketId" = t."id") AS "seated"
                FROM "event_tickets" t WHERE t."event_id" = ${eventId} AND t."status" IN ('ACTIVE', 'USED')) x
       GROUP BY x."type"`,
  ]);
  return { at: now.toISOString(), version: hallVersion(seats), today: today !== null, states: seats.map((seat) => seat.letter).join(""), types };
}

/** One answer serves everyone who watches the same hall for this long. */
const SHARED_MS = 1500;
const shared = new Map<string, { until: number; answer: Promise<LiveHallState> }>();

/** Someone was just let in, so the next look at the hall reads it again. */
export function refreshLiveHall(eventId: string): void {
  shared.delete(eventId);
}

export function liveHallState(eventId: string, now = Date.now()): Promise<LiveHallState> {
  const known = shared.get(eventId);
  if (known && known.until > now) return known.answer;
  for (const [id, { until }] of shared) if (until <= now) shared.delete(id);
  const answer = readState(eventId, new Date(now));
  shared.set(eventId, { until: now + SHARED_MS, answer });
  answer.catch(() => { if (shared.get(eventId)?.answer === answer) shared.delete(eventId); });
  return answer;
}

/** Who a seat belongs to and whether they are here, or null for a seat that is not in this hall. */
export async function liveHallSeat(eventId: string, seatId: string, now = new Date()) {
  const seat = await prisma.eventSeat.findFirst({ where: { id: seatId, eventId }, select: { id: true, blocked: true, ticketId: true } });
  if (!seat) return null;
  const today = await arrivalDay(eventId, now);
  const [ticket] = seat.ticketId ? await prisma.$queryRaw<Array<{ id: string; code: string; attendeeName: string; attendeePhone: string | null; typeName: string; arrived: boolean; lastScanAt: Date | null; lastZone: string | null }>>`
    SELECT t."id", t."ticket_code" AS "code", t."attendee_name" AS "attendeeName", t."attendee_phone" AS "attendeePhone", tt."name" AS "typeName",
           ${arrivedSql(today)} AS "arrived", last."scanned_at" AS "lastScanAt", last."zone" AS "lastZone"
      FROM "event_tickets" t
      JOIN "event_ticket_types" tt ON tt."id" = t."event_ticket_type_id"
      LEFT JOIN LATERAL (SELECT c."scanned_at", c."zone" FROM "event_ticket_check_ins" c WHERE c."event_ticket_id" = t."id" ORDER BY c."scanned_at" DESC LIMIT 1) last ON TRUE
     WHERE t."id" = ${seat.ticketId} AND t."status" IN ('ACTIVE', 'USED')` : [];
  return { seatId: seat.id, blocked: seat.blocked, ticket: ticket ?? null };
}
