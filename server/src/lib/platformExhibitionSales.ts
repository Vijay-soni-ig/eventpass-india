import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * Each exhibition's sales for the platform admin: tickets through its Event checkout plus older ticket bookings, and
 * stall bookings. Money is what buyers paid less refunds; tickets refunded one by one are no longer sold; visitors
 * are distinct buyers across both checkouts. The organizer's own Exhibitions list counts the same way.
 */
export interface ExhibitionSales {
  ticketsSold: number;
  visitors: number;
  ticketRevenue: number;
  stallRevenue: number;
}

const ZERO: ExhibitionSales = { ticketsSold: 0, visitors: 0, ticketRevenue: 0, stallRevenue: 0 };

type Row = {
  exhibition_id: string;
  tickets_sold: bigint | number;
  visitors: bigint | number;
  ticket_revenue: Prisma.Decimal | number | string;
  stall_revenue: Prisma.Decimal | number | string;
};

export async function exhibitionSalesTotals(exhibitionIds: string[]): Promise<Map<string, ExhibitionSales>> {
  if (exhibitionIds.length === 0) return new Map();
  const ids = Prisma.join(exhibitionIds);
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    WITH requested AS (
      SELECT x.id AS exhibition_id, x."eventId" AS event_id FROM exhibitions x WHERE x.id IN (${ids})
    ),
    ticket_parts AS (
      SELECT b."exhibitionId" AS exhibition_id,
             COALESCE(SUM(b.quantity) FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded')), 0) AS sold,
             COALESCE(SUM(b."amountPaid") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)
               - COALESCE(SUM(p."refundedAmount") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0) AS revenue
      FROM ticket_bookings b JOIN requested r ON r.exhibition_id = b."exhibitionId"
      LEFT JOIN payments p ON p.id = b."paymentId"
      GROUP BY b."exhibitionId"
      UNION ALL
      SELECT r.exhibition_id, 0,
             COALESCE(SUM(o."totalAmount" - p."refundedAmount") FILTER (
               WHERE o.status IN ('PAID', 'REFUNDED') AND p.status IN ('paid', 'partially_refunded', 'refunded')
             ), 0)
      FROM event_ticket_orders o JOIN requested r ON r.event_id = o."eventId"
      JOIN payments p ON p.id = o."paymentId"
      GROUP BY r.exhibition_id
      UNION ALL
      SELECT r.exhibition_id, COUNT(*), 0
      FROM event_tickets t JOIN requested r ON r.event_id = t.event_id
      JOIN event_ticket_orders o ON o.id = t.event_ticket_order_id AND o.status = 'PAID'
      WHERE t.status IN ('ACTIVE', 'USED')
      GROUP BY r.exhibition_id
    ),
    tickets AS (
      SELECT exhibition_id, SUM(sold)::bigint AS tickets_sold, SUM(revenue)::numeric AS ticket_revenue
      FROM ticket_parts GROUP BY exhibition_id
    ),
    visitors AS (
      SELECT exhibition_id, COUNT(DISTINCT user_id)::bigint AS visitors FROM (
        SELECT b."exhibitionId" AS exhibition_id, b."buyerUserId" AS user_id
        FROM ticket_bookings b JOIN requested r ON r.exhibition_id = b."exhibitionId"
        WHERE b."paymentStatus" IN ('paid', 'partially_refunded') AND b."buyerUserId" IS NOT NULL
        UNION ALL
        SELECT r.exhibition_id, o."userId"
        FROM event_ticket_orders o JOIN requested r ON r.event_id = o."eventId"
        WHERE o.status = 'PAID'
      ) u GROUP BY exhibition_id
    ),
    stalls AS (
      SELECT sb."exhibitionId" AS exhibition_id,
             COALESCE(SUM(sb."amountPaid") FILTER (WHERE sb."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)
               - COALESCE(SUM(p."refundedAmount") FILTER (WHERE sb."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0) AS stall_revenue
      FROM stall_bookings sb JOIN requested r ON r.exhibition_id = sb."exhibitionId"
      LEFT JOIN payments p ON p.id = sb."paymentId"
      GROUP BY sb."exhibitionId"
    )
    SELECT r.exhibition_id,
           COALESCE(t.tickets_sold, 0) AS tickets_sold,
           COALESCE(v.visitors, 0) AS visitors,
           COALESCE(t.ticket_revenue, 0) AS ticket_revenue,
           COALESCE(s.stall_revenue, 0) AS stall_revenue
    FROM requested r
    LEFT JOIN tickets t ON t.exhibition_id = r.exhibition_id
    LEFT JOIN visitors v ON v.exhibition_id = r.exhibition_id
    LEFT JOIN stalls s ON s.exhibition_id = r.exhibition_id
  `);
  const round2 = (value: Prisma.Decimal | number | string) => Math.round(Number(value) * 100) / 100;
  return new Map(
    rows.map((row) => [
      row.exhibition_id,
      {
        ticketsSold: Number(row.tickets_sold),
        visitors: Number(row.visitors),
        ticketRevenue: round2(row.ticket_revenue),
        stallRevenue: round2(row.stall_revenue),
      },
    ])
  );
}

export function exhibitionSalesOf(totals: Map<string, ExhibitionSales>, exhibitionId: string): ExhibitionSales {
  return totals.get(exhibitionId) ?? ZERO;
}
