import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * What an exhibition's older ticket bookings (sold before the Event checkout) add to the event's analytics, counted
 * the way the check-in screen counts them: paid or part-refunded bookings are valid, a refunded one is refunded, a
 * checked-in one is used. The Event checkout's own numbers are separate; the route adds the two.
 */
export interface LegacyEventAnalytics {
  tickets: { total: number; active: number; used: number; refunded: number };
  checkIns: number;
  orders: { paid: number; refunded: number };
  grossPaid: number;
  refundedAmount: number;
  /** Paid bookings and their tickets per day (YYYY-MM-DD in the event's timezone), for the sales trend. */
  trend: Map<string, { orders: number; tickets: number }>;
  /** Paid bookings carry no link source, so they count as direct sales. */
  direct: { orders: number; tickets: number; revenue: number };
}

const EMPTY: LegacyEventAnalytics = {
  tickets: { total: 0, active: 0, used: 0, refunded: 0 },
  checkIns: 0,
  orders: { paid: 0, refunded: 0 },
  grossPaid: 0,
  refundedAmount: 0,
  trend: new Map(),
  direct: { orders: 0, tickets: 0, revenue: 0 },
};

export async function eventAnalyticsLegacy(exhibitionId: string | null | undefined, timezone: string, since: Date, includeMoney: boolean): Promise<LegacyEventAnalytics> {
  if (!exhibitionId) return EMPTY;
  const [counts, checkIns, money, trendRows] = await Promise.all([
    prisma.ticketBooking.groupBy({
      by: ["paymentStatus", "checkInStatus"],
      where: { exhibitionId, paymentStatus: { in: ["paid", "partially_refunded", "refunded"] } },
      _sum: { quantity: true },
      _count: { _all: true },
    }),
    prisma.checkIn.count({ where: { ticketBooking: { exhibitionId } } }),
    includeMoney
      ? prisma.$queryRaw<Array<{ gross: Prisma.Decimal | null; refunded: Prisma.Decimal | null }>>(Prisma.sql`
          SELECT COALESCE(SUM(p.amount), 0) AS gross, COALESCE(SUM(p."refundedAmount"), 0) AS refunded
            FROM ticket_bookings b JOIN payments p ON p.id = b."paymentId"
           WHERE b."exhibitionId" = ${exhibitionId} AND p.status IN ('paid', 'partially_refunded', 'refunded')
        `)
      : Promise.resolve([{ gross: null, refunded: null }]),
    prisma.$queryRaw<Array<{ day: string; orders: bigint; tickets: bigint }>>(Prisma.sql`
      SELECT to_char(b."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS day,
             COUNT(*)::bigint AS orders, COALESCE(SUM(b.quantity), 0)::bigint AS tickets
        FROM ticket_bookings b
       WHERE b."exhibitionId" = ${exhibitionId} AND b."paymentStatus" IN ('paid', 'partially_refunded') AND b."createdAt" >= ${since}
       GROUP BY 1
    `),
  ]);

  const tickets = { total: 0, active: 0, used: 0, refunded: 0 };
  const orders = { paid: 0, refunded: 0 };
  let paidTickets = 0;
  for (const row of counts) {
    const quantity = row._sum.quantity ?? 0;
    tickets.total += quantity;
    if (row.paymentStatus === "refunded") {
      tickets.refunded += quantity;
      orders.refunded += row._count._all;
    } else {
      orders.paid += row._count._all;
      paidTickets += quantity;
      if (row.checkInStatus) tickets.used += quantity;
      else tickets.active += quantity;
    }
  }
  const gross = Number(money[0]?.gross ?? 0);
  const refundedAmount = Number(money[0]?.refunded ?? 0);
  return {
    tickets,
    checkIns,
    orders,
    grossPaid: gross,
    refundedAmount,
    trend: new Map(trendRows.map((row) => [row.day, { orders: Number(row.orders), tickets: Number(row.tickets) }])),
    direct: { orders: orders.paid, tickets: paidTickets, revenue: gross },
  };
}
