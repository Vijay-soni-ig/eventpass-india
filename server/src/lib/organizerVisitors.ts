import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { escapeCsvCell } from "./csv";

/**
 * The organizer's Visitors list: every ticket holder across their events.
 *
 * Two sources feed it. Tickets bought through the event checkout live in
 * `event_tickets` (one row per ticket, with its own holder); an exhibition sells
 * them on its linked event, so those rows carry the exhibition too. Exhibitions that
 * sold tickets before that checkout existed keep their `ticket_bookings`
 * (one row per booking, possibly for several people). Both are read through
 * one UNION so the list can be filtered, counted and paged in the database.
 */

export const VISITOR_PAGE_SIZE = 25;
export const MAX_VISITOR_EXPORT_ROWS = 10000;

export const VISITOR_VIEWS = ["all", "checked_in", "not_checked_in", "cancelled"] as const;
export type VisitorView = (typeof VISITOR_VIEWS)[number];
export type VisitorStatus = "active" | "checked_in" | "cancelled" | "refunded";

/** Which event the list is narrowed to: an event (new tickets) or an exhibition (older bookings). */
export type VisitorScope = { kind: "event"; id: string } | { kind: "exhibition"; id: string } | null;

export type VisitorFilters = {
  organizerIds: string[];
  scope: VisitorScope;
  search?: string;
  view: VisitorView;
};

export type VisitorRow = {
  id: string;
  source: "ticket" | "booking";
  eventId: string | null;
  exhibitionId: string | null;
  eventName: string;
  ticketTypeName: string | null;
  /** The seat, for a ticket sold by seat. */
  seatLabel: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  reference: string;
  quantity: number;
  status: VisitorStatus;
  checkedInAt: Date | null;
  issuedAt: Date;
  /** The payment that bought this ticket; refunds go through it. */
  paymentId: string | null;
};

export type VisitorCounts = Record<VisitorView, number>;

/** Parses the `event` query value: "event:<uuid>" or "exhibition:<uuid>". */
export function parseVisitorScope(value: string | undefined): VisitorScope | "invalid" {
  if (!value || value === "all") return null;
  const match = /^(event|exhibition):([A-Za-z0-9_-]{1,64})$/.exec(value);
  if (!match) return "invalid";
  return { kind: match[1].toLowerCase() as "event" | "exhibition", id: match[2] };
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Every ticket holder of the organizer's non-archived events, before any filter. */
function visitorsSource(organizerIds: string[]) {
  const organizers = Prisma.join(organizerIds);
  return Prisma.sql`
    SELECT t.id,
           'ticket'::text AS source,
           e.id AS "eventId",
           ex.id AS "exhibitionId",
           COALESCE(ex.name, e.title) AS "eventName",
           tt.name AS "ticketTypeName",
           t.seat_label AS "seatLabel",
           t.attendee_name AS name,
           t.attendee_email AS email,
           t.attendee_phone AS phone,
           t.ticket_code AS reference,
           1 AS quantity,
           CASE t.status
             WHEN 'USED' THEN 'checked_in'
             WHEN 'ACTIVE' THEN 'active'
             WHEN 'CANCELLED' THEN 'cancelled'
             ELSE 'refunded'
           END AS status,
           t.checked_in_at AS "checkedInAt",
           t.issued_at AS "issuedAt",
           o."paymentId" AS "paymentId"
      FROM event_tickets t
      JOIN event_ticket_orders o ON o.id = t.event_ticket_order_id
      JOIN events e ON e.id = t.event_id
      JOIN event_ticket_types tt ON tt.id = t.event_ticket_type_id
      LEFT JOIN exhibitions ex ON ex."eventId" = e.id
     WHERE e."organizerId" IN (${organizers})
       AND e."archivedAt" IS NULL
    UNION ALL
    SELECT b.id,
           'booking'::text AS source,
           x."eventId" AS "eventId",
           x.id AS "exhibitionId",
           x.name AS "eventName",
           ty.name AS "ticketTypeName",
           NULL::text AS "seatLabel",
           b."attendeeName" AS name,
           b."attendeeEmail" AS email,
           b."attendeePhone" AS phone,
           upper(left(b."qrCode", 8)) AS reference,
           b.quantity AS quantity,
           CASE
             WHEN b."paymentStatus" = 'refunded' THEN 'refunded'
             WHEN b."checkInStatus" THEN 'checked_in'
             ELSE 'active'
           END AS status,
           b."checkInTime" AS "checkedInAt",
           b."createdAt" AS "issuedAt",
           b."paymentId" AS "paymentId"
      FROM ticket_bookings b
      JOIN exhibitions x ON x.id = b."exhibitionId"
      LEFT JOIN events xe ON xe.id = x."eventId"
      LEFT JOIN ticket_types ty ON ty.id = b."ticketTypeId"
     WHERE x."organizerId" IN (${organizers})
       AND (x."eventId" IS NULL OR xe."archivedAt" IS NULL)
       AND b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')
  `;
}

function scopeCondition(scope: VisitorScope) {
  if (!scope) return Prisma.sql`TRUE`;
  return scope.kind === "event"
    ? Prisma.sql`v."eventId" = ${scope.id}`
    : Prisma.sql`v."exhibitionId" = ${scope.id}`;
}

function searchCondition(search: string | undefined) {
  const term = search?.trim();
  if (!term) return Prisma.sql`TRUE`;
  const pattern = `%${escapeLike(term)}%`;
  return Prisma.sql`(
    v.name ILIKE ${pattern} OR v.email ILIKE ${pattern} OR v.phone ILIKE ${pattern} OR v.reference ILIKE ${pattern}
  )`;
}

function viewCondition(view: VisitorView) {
  switch (view) {
    case "checked_in":
      return Prisma.sql`v.status = 'checked_in'`;
    case "not_checked_in":
      return Prisma.sql`v.status = 'active'`;
    case "cancelled":
      return Prisma.sql`v.status IN ('cancelled', 'refunded')`;
    default:
      return Prisma.sql`TRUE`;
  }
}

function filteredVisitors(filters: VisitorFilters, withView: boolean) {
  return Prisma.sql`
    SELECT v.* FROM (${visitorsSource(filters.organizerIds)}) v
     WHERE ${scopeCondition(filters.scope)}
       AND ${searchCondition(filters.search)}
       AND ${withView ? viewCondition(filters.view) : Prisma.sql`TRUE`}
  `;
}

type CountRow = { status: VisitorStatus; count: bigint };

/** Tile counts for the chosen event and search; they ignore the tile that is selected. */
export async function countVisitors(filters: VisitorFilters): Promise<VisitorCounts> {
  const rows = await prisma.$queryRaw<CountRow[]>`
    SELECT f.status, count(*) AS count FROM (${filteredVisitors(filters, false)}) f GROUP BY f.status
  `;
  const by = (status: VisitorStatus) => Number(rows.find((row) => row.status === status)?.count ?? 0);
  const checkedIn = by("checked_in");
  const notCheckedIn = by("active");
  const cancelled = by("cancelled") + by("refunded");
  return { all: checkedIn + notCheckedIn + cancelled, checked_in: checkedIn, not_checked_in: notCheckedIn, cancelled };
}

type RawVisitorRow = Omit<VisitorRow, "quantity"> & { quantity: number | bigint };

export async function listVisitors(filters: VisitorFilters, options: { skip: number; take: number }): Promise<VisitorRow[]> {
  const rows = await prisma.$queryRaw<RawVisitorRow[]>`
    ${filteredVisitors(filters, true)}
    ORDER BY "issuedAt" DESC, id DESC
    OFFSET ${options.skip} LIMIT ${options.take}
  `;
  return rows.map((row) => ({ ...row, quantity: Number(row.quantity) }));
}

const STATUS_LABEL: Record<VisitorStatus, string> = {
  active: "Not checked in",
  checked_in: "Checked in",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

const UTF8_BOM = String.fromCharCode(0xfeff);
const HEADER = ["Name", "Email", "Phone", "Event", "Ticket type", "Seat", "Tickets", "Reference", "Status", "Checked in at", "Issued at"];

/** The filtered list as an Excel-friendly CSV (BOM, formula-injection-safe cells). */
export async function buildVisitorsCsv(filters: VisitorFilters) {
  const rows = await listVisitors(filters, { skip: 0, take: MAX_VISITOR_EXPORT_ROWS });
  const lines = rows.map((row) => [
    row.name ?? "",
    row.email ?? "",
    row.phone ?? "",
    row.eventName,
    row.ticketTypeName ?? "",
    row.seatLabel ?? "",
    row.quantity,
    row.reference,
    STATUS_LABEL[row.status],
    row.checkedInAt ? new Date(row.checkedInAt).toISOString() : "",
    new Date(row.issuedAt).toISOString(),
  ].map(escapeCsvCell).join(","));
  return { csv: UTF8_BOM + [HEADER.map(escapeCsvCell).join(","), ...lines].join("\n"), count: rows.length };
}

/** The events the picker offers: events that sell tickets and exhibitions, newest first. */
export async function visitorEventOptions(organizerIds: string[]) {
  const [events, exhibitions] = await Promise.all([
    prisma.event.findMany({
      where: { organizerId: { in: organizerIds }, archivedAt: null, eventType: { not: "EXHIBITION" }, exhibition: { is: null } },
      select: { id: true, title: true, startDate: true, createdAt: true },
    }),
    prisma.exhibition.findMany({
      where: { organizerId: { in: organizerIds }, OR: [{ eventId: null }, { event: { archivedAt: null } }] },
      select: { id: true, name: true, startDate: true, createdAt: true },
    }),
  ]);
  const options = [
    ...events.map((e) => ({ option: { value: `event:${e.id}`, kind: "event" as const, name: e.title, startDate: e.startDate }, sortAt: e.startDate ?? e.createdAt })),
    ...exhibitions.map((x) => ({ option: { value: `exhibition:${x.id}`, kind: "exhibition" as const, name: x.name, startDate: x.startDate }, sortAt: x.startDate ?? x.createdAt })),
  ];
  return options.sort((a, b) => b.sortAt.getTime() - a.sortAt.getTime()).map((entry) => entry.option);
}
