import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { eventStartInstant } from "./refundWindow";

/** What an organizer can choose: the QR code of a ticket appears this many hours before the event starts. */
export const ENTRY_CODE_HOURS = [3, 24] as const;

interface CodeTiming { hours: number | null; startDate: Date | null; startTime: string | null; timezone: string; counter: boolean }

function opensAtFor(row: CodeTiming, now: Date): Date | null {
  if (row.hours === null || row.counter) return null;
  const start = eventStartInstant(row);
  const opensAt = start && new Date(start.getTime() - row.hours * 3_600_000);
  return opensAt && opensAt > now ? opensAt : null;
}

/** The same for a list of tickets whose event was read already. */
export const listedCodeOpensAt = (ticket: CodeTiming & { status: string }, now = new Date()) => (ticket.status === "ACTIVE" ? opensAtFor(ticket, now) : null);

/**
 * When the QR code of an unused ticket appears, or null when it can be shown now. A code that comes late can't be sold on
 * as a picture weeks ahead. A ticket bought at the counter always has its code: the buyer is standing there.
 */
export async function entryCodeOpensAt(ticketId: string, db: Prisma.TransactionClient | typeof prisma = prisma, now = new Date()): Promise<Date | null> {
  const [row] = await db.$queryRaw<CodeTiming[]>`
    SELECT e."entry_code_hours" AS "hours", COALESCE(r."visitDate", e."startDate") AS "startDate", e."startTime", e."timezone",
           EXISTS (SELECT 1 FROM "event_counter_sales" s WHERE s."orderId" = t."event_ticket_order_id") AS "counter"
      FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id"
      LEFT JOIN "event_ticket_reservations" r ON r."orderId" = t."event_ticket_order_id" AND r."eventTicketTypeId" = t."event_ticket_type_id"
     WHERE t."id" = ${ticketId} AND t."status" = 'ACTIVE' LIMIT 1`;
  return row ? opensAtFor(row, now) : null;
}

/** "Fri, 2 Jan at 10:00 am", in India time like the other times in our messages. */
export function entryCodeTimeText(opensAt: Date): string {
  const day = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(opensAt);
  const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(opensAt);
  return `${day} at ${time}`;
}
