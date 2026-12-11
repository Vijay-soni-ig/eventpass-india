import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * What each organizer has sold, for the platform admin: tickets through the Event checkout (every event type, and
 * the Event behind each exhibition) plus older exhibition ticket bookings, and stall bookings. Money is what buyers
 * paid less what was refunded, the same rule the organizer's own screens use; tickets refunded one by one are no
 * longer sold. Visitors are distinct buyers across both checkouts.
 */
export interface OrganizerSalesTotals {
  events: number;
  exhibitors: number;
  ticketsSold: number;
  visitors: number;
  ticketRevenue: number;
  stallRevenue: number;
}

const ZERO: OrganizerSalesTotals = { events: 0, exhibitors: 0, ticketsSold: 0, visitors: 0, ticketRevenue: 0, stallRevenue: 0 };

type Row = {
  organizer_id: string;
  events: number;
  exhibitors: number;
  tickets_sold: bigint | number;
  visitors: bigint | number;
  ticket_revenue: Prisma.Decimal | number | string;
  stall_revenue: Prisma.Decimal | number | string;
};

export async function organizerSalesTotals(organizerIds: string[]): Promise<Map<string, OrganizerSalesTotals>> {
  if (organizerIds.length === 0) return new Map();
  const ids = Prisma.join(organizerIds);
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    WITH requested AS (SELECT unnest(ARRAY[${ids}]::text[]) AS organizer_id),
    event_counts AS (
      SELECT ev."organizerId" AS organizer_id, COUNT(*)::int AS events
      FROM events ev JOIN requested r ON r.organizer_id = ev."organizerId"
      WHERE ev."archivedAt" IS NULL
      GROUP BY ev."organizerId"
    ),
    exhibitor_counts AS (
      SELECT organizer_id, COUNT(DISTINCT business_id)::int AS exhibitors FROM (
        SELECT x."organizerId" AS organizer_id, ee."exhibitorBusinessId" AS business_id
        FROM exhibition_exhibitors ee JOIN exhibitions x ON x.id = ee."exhibitionId"
        JOIN requested r ON r.organizer_id = x."organizerId"
        UNION ALL
        SELECT ev."organizerId", ep."exhibitorBusinessId"
        FROM event_exhibitor_participations ep JOIN events ev ON ev.id = ep."eventId"
        JOIN requested r ON r.organizer_id = ev."organizerId"
      ) b GROUP BY organizer_id
    ),
    ticket_parts AS (
      -- Older exhibition bookings.
      SELECT x."organizerId" AS organizer_id,
             COALESCE(SUM(b.quantity) FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded')), 0) AS sold,
             COALESCE(SUM(b."amountPaid") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)
               - COALESCE(SUM(p."refundedAmount") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0) AS revenue
      FROM ticket_bookings b JOIN exhibitions x ON x.id = b."exhibitionId"
      JOIN requested r ON r.organizer_id = x."organizerId"
      LEFT JOIN payments p ON p.id = b."paymentId"
      GROUP BY x."organizerId"
      UNION ALL
      -- Event checkout orders: paid after discounts, less refunds.
      SELECT ev."organizerId",
             0,
             COALESCE(SUM(o."totalAmount" - p."refundedAmount") FILTER (
               WHERE o.status IN ('PAID', 'REFUNDED') AND p.status IN ('paid', 'partially_refunded', 'refunded')
             ), 0)
      FROM event_ticket_orders o JOIN events ev ON ev.id = o."eventId"
      JOIN requested r ON r.organizer_id = ev."organizerId"
      JOIN payments p ON p.id = o."paymentId"
      GROUP BY ev."organizerId"
      UNION ALL
      -- Event checkout tickets still valid (refunded or cancelled ones are not sold).
      SELECT ev."organizerId", COUNT(*), 0
      FROM event_tickets t JOIN events ev ON ev.id = t.event_id
      JOIN requested r ON r.organizer_id = ev."organizerId"
      JOIN event_ticket_orders o ON o.id = t.event_ticket_order_id AND o.status = 'PAID'
      WHERE t.status IN ('ACTIVE', 'USED')
      GROUP BY ev."organizerId"
    ),
    tickets AS (
      SELECT organizer_id, SUM(sold)::bigint AS tickets_sold, SUM(revenue)::numeric AS ticket_revenue
      FROM ticket_parts GROUP BY organizer_id
    ),
    visitors AS (
      SELECT organizer_id, COUNT(DISTINCT user_id)::bigint AS visitors FROM (
        SELECT x."organizerId" AS organizer_id, b."buyerUserId" AS user_id
        FROM ticket_bookings b JOIN exhibitions x ON x.id = b."exhibitionId"
        JOIN requested r ON r.organizer_id = x."organizerId"
        WHERE b."paymentStatus" IN ('paid', 'partially_refunded') AND b."buyerUserId" IS NOT NULL
        UNION ALL
        SELECT ev."organizerId", o."userId"
        FROM event_ticket_orders o JOIN events ev ON ev.id = o."eventId"
        JOIN requested r ON r.organizer_id = ev."organizerId"
        WHERE o.status = 'PAID'
      ) u GROUP BY organizer_id
    ),
    stalls AS (
      SELECT x."organizerId" AS organizer_id,
             COALESCE(SUM(p.amount - p."refundedAmount") FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric AS stall_revenue
      FROM stall_bookings sb JOIN exhibitions x ON x.id = sb."exhibitionId"
      JOIN requested r ON r.organizer_id = x."organizerId"
      JOIN payments p ON p.id = sb."paymentId"
      GROUP BY x."organizerId"
    )
    SELECT r.organizer_id,
           COALESCE(ec.events, 0) AS events,
           COALESCE(xc.exhibitors, 0) AS exhibitors,
           COALESCE(t.tickets_sold, 0) AS tickets_sold,
           COALESCE(v.visitors, 0) AS visitors,
           COALESCE(t.ticket_revenue, 0) AS ticket_revenue,
           COALESCE(s.stall_revenue, 0) AS stall_revenue
    FROM requested r
    LEFT JOIN event_counts ec ON ec.organizer_id = r.organizer_id
    LEFT JOIN exhibitor_counts xc ON xc.organizer_id = r.organizer_id
    LEFT JOIN tickets t ON t.organizer_id = r.organizer_id
    LEFT JOIN visitors v ON v.organizer_id = r.organizer_id
    LEFT JOIN stalls s ON s.organizer_id = r.organizer_id
  `);
  const round2 = (value: Prisma.Decimal | number | string) => Math.round(Number(value) * 100) / 100;
  return new Map(
    rows.map((row) => [
      row.organizer_id,
      {
        events: Number(row.events),
        exhibitors: Number(row.exhibitors),
        ticketsSold: Number(row.tickets_sold),
        visitors: Number(row.visitors),
        ticketRevenue: round2(row.ticket_revenue),
        stallRevenue: round2(row.stall_revenue),
      },
    ])
  );
}

export function salesOf(totals: Map<string, OrganizerSalesTotals>, organizerId: string): OrganizerSalesTotals {
  return totals.get(organizerId) ?? ZERO;
}
