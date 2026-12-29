import { ticketSeat } from "./ticketSeat";
import { prisma } from "./prisma";
import { entryCodeOpensAt } from "./entryCode";
import { ticketShowsQr } from "./eventDays";
import { buildQrPayload } from "./eventTicketIssuance";
import { renderEventTicketPdf, renderEventTicketsPdf, type TicketPdfInput } from "./ticketPdf";

type Row = {
  id: string;
  ticketCode: string;
  status: string;
  attendeeName: string;
  orderId: string;
  eventTitle: string;
  eventDescription: string | null;
  eventStartDate: Date | null;
  eventEndDate: Date | null;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  city: string | null;
  refundPolicy: string | null;
  ticketTypeName: string;
  orderTotalAmount: string | number;
  currency: string;
  visitDate: Date | null;
};

const dayFormat = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const dayShort = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

function formatDays(start: Date | null, end: Date | null): string {
  if (!start) return "Date to be announced";
  if (!end || end.getTime() === start.getTime()) return dayFormat.format(start);
  return `${dayShort.format(start)} to ${dayFormat.format(end)}`;
}

/** "14:30" -> "2:30 pm". Anything that is not HH:MM is dropped rather than printed wrongly. */
export function clockText(value: string | null): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const hour = Number(match[1]);
  if (hour > 23) return null;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${match[2]} ${hour >= 12 ? "pm" : "am"}`;
}

function paidText(total: string | number, currency: string): string | null {
  const amount = Number(total);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const rupees = currency === "INR";
  const formatted = amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return rupees ? `₹${formatted}` : `${currency} ${formatted}`;
}

export type LoadedTicket = { status: string; input: TicketPdfInput; attendeeEmail: string; lastDay: Date | null; timezone: string };

/**
 * Reads what the ticket PDF shows. When `userId` is given the ticket must belong to that user
 * (the download route); the confirmation email passes none because it already holds the ticket id.
 */
export async function loadTicketPdfInput(ticketId: string, userId?: string, options = { hall: true }): Promise<LoadedTicket | null> {
  const rows = await prisma.$queryRawUnsafe<Array<Row & { attendeeEmail: string; seatLabel: string | null; timezone: string }>>(
    `SELECT t."id", t."ticket_code" AS "ticketCode", t."status", t."attendee_name" AS "attendeeName",
       t."attendee_email" AS "attendeeEmail", t."event_ticket_order_id" AS "orderId",
       e."title" AS "eventTitle", e."description" AS "eventDescription", e."startDate" AS "eventStartDate",
       e."endDate" AS "eventEndDate", e."startTime" AS "startTime", e."endTime" AS "endTime",
       e."venue" AS "venue", e."city" AS "city", e."refundPolicy" AS "refundPolicy", e."timezone" AS "timezone",
       tt."name" AS "ticketTypeName", t."seat_label" AS "seatLabel", o."totalAmount" AS "orderTotalAmount", o."currency" AS "currency",
       r."visitDate" AS "visitDate"
      FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id"
      JOIN "event_ticket_types" tt ON tt."id" = t."event_ticket_type_id"
      JOIN "event_ticket_orders" o ON o."id" = t."event_ticket_order_id"
      LEFT JOIN "event_ticket_reservations" r ON r."orderId" = o."id" AND r."eventTicketTypeId" = t."event_ticket_type_id"
      WHERE t."id" = $1 ${userId ? `AND t."user_id" = $2` : ""} LIMIT 1`,
    ...(userId ? [ticketId, userId] : [ticketId]),
  );
  const row = rows[0];
  if (!row) return null;
  const place = [row.venue, row.city].map((part) => part?.trim()).filter(Boolean).join(", ") || null;
  const input: TicketPdfInput = {
    eventTitle: row.eventTitle,
    ticketTypeName: row.seatLabel ? `${row.ticketTypeName} · ${row.seatLabel}` : row.ticketTypeName,
    dateText: row.visitDate ? formatDays(row.visitDate, row.visitDate) : formatDays(row.eventStartDate, row.eventEndDate),
    startTimeText: clockText(row.startTime),
    endTimeText: clockText(row.endTime),
    place,
    attendeeName: row.attendeeName,
    ticketCode: row.ticketCode,
    qrPayload: buildQrPayload(row.id, row.ticketCode),
    paidText: paidText(row.orderTotalAmount, row.currency),
    orderRef: row.orderId.slice(0, 8).toUpperCase(),
    refundPolicy: row.refundPolicy,
    description: row.eventDescription,
    mapsUrl: place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}` : null,
  };
  input.seat = row.seatLabel && options.hall ? await ticketSeat(ticketId) : null;
  return { status: row.status, input, attendeeEmail: row.attendeeEmail, lastDay: row.visitDate ?? row.eventEndDate ?? row.eventStartDate, timezone: row.timezone };
}

export async function renderTicketPdfForId(ticketId: string, userId?: string): Promise<{ status: string; pdf: Buffer | null; fileName: string; codeOpensAt?: Date } | null> {
  const loaded = await loadTicketPdfInput(ticketId, userId);
  if (!loaded) return null;
  if (!ticketShowsQr(loaded.status, loaded.lastDay, new Date(), loaded.timezone)) return { status: loaded.status, pdf: null, fileName: "" };
  const codeOpensAt = await entryCodeOpensAt(ticketId);
  if (codeOpensAt) return { status: loaded.status, pdf: null, fileName: "", codeOpensAt };
  const safeTitle = loaded.input.eventTitle.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "event";
  return { status: loaded.status, pdf: await renderEventTicketPdf(loaded.input), fileName: `ticket-${safeTitle}-${loaded.input.ticketCode}.pdf` };
}

/** The tickets of one order in one file, to print at the counter: a page for each ticket and, for seats, one hall page at the end with all of them marked. */
export async function renderOrderTicketsPdf(orderId: string): Promise<{ pdf: Buffer; fileName: string } | null> {
  const tickets = await prisma.eventTicket.findMany({ where: { eventTicketOrderId: orderId, status: "ACTIVE" }, orderBy: [{ seatLabel: "asc" }, { id: "asc" }], select: { id: true } });
  const inputs: TicketPdfInput[] = [];
  for (const [index, { id }] of tickets.entries()) {
    const loaded = await loadTicketPdfInput(id, undefined, { hall: index === tickets.length - 1 });
    if (loaded) inputs.push(loaded.input);
  }
  if (inputs.length === 0) return null;
  return { pdf: await renderEventTicketsPdf(inputs), fileName: `tickets-${orderId.slice(0, 8)}.pdf` };
}
