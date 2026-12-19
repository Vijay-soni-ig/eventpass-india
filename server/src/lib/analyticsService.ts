import { pendingDutyAttention } from "./platformAttention";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { exhibitionSalesOf, exhibitionSalesTotals } from "./platformExhibitionSales";
import { organizerSalesTotals, salesOf } from "./platformSalesTotals";

// ----------------------------------------------------------------------------
// Reusable analytics queries. Every number here comes from a real aggregate
// query against the actual tables — nothing is fabricated, and an
// exhibition/organizer with no data simply gets zeros/empty arrays back,
// never placeholder numbers. Routes call these; React components only ever
// render what a route returns.
// ----------------------------------------------------------------------------

export interface DateRange {
  from?: Date;
  to?: Date;
}

function dateRangeClause(column: string, range?: DateRange): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (range?.from) parts.push(Prisma.sql`${Prisma.raw(column)} >= ${range.from}`);
  if (range?.to) parts.push(Prisma.sql`${Prisma.raw(column)} <= ${range.to}`);
  if (parts.length === 0) return Prisma.sql``;
  return Prisma.sql`AND ${Prisma.join(parts, " AND ")}`;
}

// -------- Organizer dashboard --------

export interface OrganizerDashboardOptions extends DateRange {
  exhibitionId?: string;
  revenueOrganizerIds: string[];
  leadOrganizerIds: string[];
}

export interface OrganizerDashboardMetrics {
  totalExhibitions: number;
  activeExhibitions: number;
  // Phase 21C (P2-2 fix): renamed from the old, misleading "totalExhibitors"
  // (which actually only ever counted CONFIRMED participations) — kept as
  // its own accurate field rather than silently redefined, plus a genuine
  // total across every status so the UI can show "confirmed / total"
  // exactly like it already does for exhibitions and stalls.
  confirmedExhibitors: number;
  totalExhibitorsAllStatuses: number;
  totalStalls: number;
  occupiedStalls: number;
  totalVisitors: number;
  totalCheckIns: number;
  attendanceRate: number;
  ticketRevenue: number | null;
  stallRevenue: number | null;
  totalRevenue: number | null;
  totalLeads: number | null;
  convertedLeads: number | null;
  leadConversionRate: number | null;
}

export async function getOrganizerDashboard(
  organizerIds: string[],
  opts: OrganizerDashboardOptions
): Promise<OrganizerDashboardMetrics> {
  const revenueOrganizerIds = organizerIds.filter((id) => opts.revenueOrganizerIds.includes(id));
  const leadOrganizerIds = organizerIds.filter((id) => opts.leadOrganizerIds.includes(id));

  if (organizerIds.length === 0) {
    return {
      totalExhibitions: 0,
      activeExhibitions: 0,
      confirmedExhibitors: 0,
      totalExhibitorsAllStatuses: 0,
      totalStalls: 0,
      occupiedStalls: 0,
      totalVisitors: 0,
      totalCheckIns: 0,
      attendanceRate: 0,
      ticketRevenue: null,
      stallRevenue: null,
      totalRevenue: null,
      totalLeads: null,
      convertedLeads: null,
      leadConversionRate: null,
    };
  }

  const exhibitionScope: Prisma.ExhibitionWhereInput = {
    organizerId: { in: organizerIds },
    ...(opts.exhibitionId ? { id: opts.exhibitionId } : {}),
  };
  const revenueExhibitionScope: Prisma.ExhibitionWhereInput = {
    ...exhibitionScope,
    organizerId: { in: revenueOrganizerIds },
  };
  const leadExhibitionScope: Prisma.ExhibitionWhereInput = {
    ...exhibitionScope,
    organizerId: { in: leadOrganizerIds },
  };
  const [revenueExhibition, leadExhibition] = opts.exhibitionId
    ? await Promise.all([
        revenueOrganizerIds.length > 0
          ? prisma.exhibition.findFirst({ where: revenueExhibitionScope, select: { id: true } })
          : Promise.resolve(null),
        leadOrganizerIds.length > 0
          ? prisma.exhibition.findFirst({ where: leadExhibitionScope, select: { id: true } })
          : Promise.resolve(null),
      ])
    : [null, null];
  const includeRevenue = revenueOrganizerIds.length > 0 && (!opts.exhibitionId || Boolean(revenueExhibition));
  const includeLeads = leadOrganizerIds.length > 0 && (!opts.exhibitionId || Boolean(leadExhibition));
  const bookingCreatedAt: Prisma.DateTimeFilter | undefined =
    opts.from || opts.to ? { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lte: opts.to } : {}) } : undefined;

  const [
    totalExhibitions,
    activeEventExhibitions,
    activeLegacyExhibitions,
    confirmedExhibitors,
    totalExhibitorsAllStatuses,
    stallStats,
    legacyTotalVisitors,
    legacyTotalCheckIns,
    ticketRevenueAgg,
    stallRevenueAgg,
    leadStats,
    linkedEvents,
  ] = await Promise.all([
    prisma.exhibition.count({ where: exhibitionScope }),
    prisma.event.count({ where: { organizerId: { in: organizerIds }, eventType: "EXHIBITION", status: "PUBLISHED", exhibition: exhibitionScope } }),
    prisma.exhibition.count({ where: { ...exhibitionScope, eventId: null, status: "live" } }),
    prisma.exhibitionExhibitor.count({ where: { exhibition: exhibitionScope, status: "confirmed" } }),
    prisma.exhibitionExhibitor.count({ where: { exhibition: exhibitionScope } }),
    prisma.stall.groupBy({
      by: ["status"],
      where: { exhibition: exhibitionScope },
      _count: { _all: true },
    }),
    prisma.ticketBooking.count({
      where: { exhibition: exhibitionScope, paymentStatus: "paid", ...(bookingCreatedAt ? { createdAt: bookingCreatedAt } : {}) },
    }),
    prisma.checkIn.count({
      where: {
        ticketBooking: { exhibition: exhibitionScope, ...(bookingCreatedAt ? { createdAt: bookingCreatedAt } : {}) },
      },
    }),
    includeRevenue
      ? prisma.ticketBooking.aggregate({
          where: { exhibition: revenueExhibitionScope, paymentStatus: "paid", ...(bookingCreatedAt ? { createdAt: bookingCreatedAt } : {}) },
          _sum: { amountPaid: true },
        })
      : null,
    includeRevenue
      ? prisma.stallBooking.aggregate({
          where: { exhibition: revenueExhibitionScope, paymentStatus: "paid", ...(bookingCreatedAt ? { createdAt: bookingCreatedAt } : {}) },
          _sum: { amountPaid: true },
        })
      : null,
    includeLeads
      ? prisma.lead.groupBy({
          by: ["status"],
          where: { exhibitionExhibitor: { exhibition: leadExhibitionScope }, ...(bookingCreatedAt ? { capturedAt: bookingCreatedAt } : {}) },
          _count: { _all: true },
        })
      : null,
    prisma.event.findMany({
      where: { organizerId: { in: organizerIds }, eventType: "EXHIBITION", exhibition: exhibitionScope },
      select: { id: true, organizerId: true },
    }),
  ]);

  const linkedEventIds = linkedEvents.map((event) => event.id);
  const linkedRevenueEventIds = linkedEvents
    .filter((event) => includeRevenue && revenueOrganizerIds.includes(event.organizerId))
    .map((event) => event.id);
  const linkedEventMetrics = linkedEventIds.length > 0
    ? await (async () => {
        const [visitorRows, checkInRows, revenueRows, attendedRows] = await Promise.all([
          prisma.$queryRaw<Array<{ count: bigint | number }>>`
            SELECT COUNT(DISTINCT o.id)::int AS count
            FROM event_ticket_orders o
            JOIN event_ticket_reservations r ON r."orderId" = o.id AND r."eventId" = o."eventId"
            JOIN event_ticket_types ett ON ett.id = r."eventTicketTypeId" AND ett."eventId" = o."eventId"
            JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId"
            JOIN exhibitions ex ON ex."eventId" = o."eventId" AND ex.id = tt."exhibitionId"
            JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
            WHERE o."eventId" IN (${Prisma.join(linkedEventIds)})
              AND o.status = 'PAID'
            ${dateRangeClause('o."createdAt"', { from: opts.from, to: opts.to })}
          `,
          prisma.$queryRaw<Array<{ count: bigint | number }>>`
            SELECT COUNT(*)::int AS count
            FROM event_ticket_check_ins ci
            JOIN event_tickets t ON t.id = ci."event_ticket_id" AND t."event_id" = ci."event_id"
            JOIN event_ticket_orders o ON o.id = t."event_ticket_order_id" AND o."eventId" = t."event_id" AND o.status = 'PAID'
            JOIN event_ticket_types ett ON ett.id = t."event_ticket_type_id" AND ett."eventId" = ci."event_id"
            JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId"
            JOIN exhibitions ex ON ex."eventId" = ci."event_id" AND ex.id = tt."exhibitionId"
            JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
            WHERE ci."event_id" IN (${Prisma.join(linkedEventIds)})
              AND t.status = 'USED'
            ${dateRangeClause('o."createdAt"', { from: opts.from, to: opts.to })}
          `,
          includeRevenue && linkedRevenueEventIds.length > 0
            ? prisma.$queryRaw<Array<{ total: Prisma.Decimal | number | string }>>`
                -- What was paid, less anything refunded (a ticket may have gone back on its own).
                SELECT COALESCE(SUM(o."totalAmount" - p."refundedAmount"), 0)::numeric AS total
                FROM event_ticket_orders o
                JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
                WHERE o."eventId" IN (${Prisma.join(linkedRevenueEventIds)})
                  AND o.status = 'PAID'
                  AND EXISTS (
                    SELECT 1
                    FROM event_ticket_reservations r
                    JOIN event_ticket_types ett ON ett.id = r."eventTicketTypeId" AND ett."eventId" = o."eventId"
                    JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId"
                    JOIN exhibitions ex ON ex."eventId" = o."eventId" AND ex.id = tt."exhibitionId"
                    WHERE r."orderId" = o.id AND r."eventId" = o."eventId"
                  )
                ${dateRangeClause('o."createdAt"', { from: opts.from, to: opts.to })}
              `
            : Promise.resolve([{ total: 0 }]),
          // Visitors are counted per order, so attendance is the orders with anyone checked in (a group of 3 who
          // all came is one attended order, not 3 of 1).
          prisma.$queryRaw<Array<{ count: bigint | number }>>`
            SELECT COUNT(DISTINCT o.id)::int AS count
            FROM event_tickets t
            JOIN event_ticket_orders o ON o.id = t."event_ticket_order_id" AND o."eventId" = t."event_id" AND o.status = 'PAID'
            JOIN event_ticket_types ett ON ett.id = t."event_ticket_type_id" AND ett."eventId" = t."event_id"
            JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId"
            JOIN exhibitions ex ON ex."eventId" = t."event_id" AND ex.id = tt."exhibitionId"
            JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
            WHERE t."event_id" IN (${Prisma.join(linkedEventIds)})
              AND t.status = 'USED'
            ${dateRangeClause('o."createdAt"', { from: opts.from, to: opts.to })}
          `,
        ]);
        return {
          visitors: Number(visitorRows[0]?.count ?? 0),
          checkIns: Number(checkInRows[0]?.count ?? 0),
          attendedVisitors: Number(attendedRows[0]?.count ?? 0),
          ticketRevenue: includeRevenue ? Number(revenueRows[0]?.total ?? 0) : 0,
        };
      })()
    : { visitors: 0, checkIns: 0, attendedVisitors: 0, ticketRevenue: 0 };

  const totalVisitors = legacyTotalVisitors + linkedEventMetrics.visitors;
  const totalCheckIns = legacyTotalCheckIns + linkedEventMetrics.checkIns;
  const activeExhibitions = activeEventExhibitions + activeLegacyExhibitions;
  const totalStalls = stallStats.reduce((sum, s) => sum + s._count._all, 0);
  const occupiedStalls = stallStats.filter((s) => s.status === "sold" || s.status === "reserved").reduce((sum, s) => sum + s._count._all, 0);
  const attendanceRate = totalVisitors > 0 ? Math.min(1, (legacyTotalCheckIns + linkedEventMetrics.attendedVisitors) / totalVisitors) : 0;

  const ticketRevenue = includeRevenue
    ? Number(ticketRevenueAgg?._sum.amountPaid ?? 0) + linkedEventMetrics.ticketRevenue
    : null;
  const stallRevenue = includeRevenue ? Number(stallRevenueAgg?._sum.amountPaid ?? 0) : null;
  const totalRevenue = includeRevenue ? (ticketRevenue ?? 0) + (stallRevenue ?? 0) : null;

  let totalLeads: number | null = null;
  let convertedLeads: number | null = null;
  let leadConversionRate: number | null = null;
  if (includeLeads && leadStats) {
    totalLeads = leadStats.reduce((sum, s) => sum + s._count._all, 0);
    convertedLeads = leadStats.find((s) => s.status === "converted")?._count._all ?? 0;
    const lost = leadStats.find((s) => s.status === "lost")?._count._all ?? 0;
    const closed = convertedLeads + lost;
    leadConversionRate = closed > 0 ? convertedLeads / closed : 0;
  }

  return {
    totalExhibitions,
    activeExhibitions,
    confirmedExhibitors,
    totalExhibitorsAllStatuses,
    totalStalls,
    occupiedStalls,
    totalVisitors,
    totalCheckIns,
    attendanceRate,
    ticketRevenue,
    stallRevenue,
    totalRevenue,
    totalLeads,
    convertedLeads,
    leadConversionRate,
  };
}

// -------- Exhibition-level analytics --------

interface DaySeriesRow {
  day: Date;
  count: bigint | number;
}

async function daySeries(table: "ticket_bookings", exhibitionId: string, range?: DateRange) {
  const rows = await prisma.$queryRaw<DaySeriesRow[]>`
    SELECT date_trunc('day', "createdAt")::date AS day, COUNT(*)::int AS count
    FROM ${Prisma.raw(table)}
    WHERE "exhibitionId" = ${exhibitionId} AND "paymentStatus" = 'paid'
    ${dateRangeClause('"createdAt"', range)}
    GROUP BY day ORDER BY day
  `;
  return rows.map((r) => ({ date: r.day.toISOString().slice(0, 10), count: Number(r.count) }));
}

async function checkInDaySeries(exhibitionId: string, range?: DateRange) {
  const rows = await prisma.$queryRaw<DaySeriesRow[]>`
    SELECT date_trunc('day', ci."scannedAt")::date AS day, COUNT(*)::int AS count
    FROM check_ins ci
    JOIN ticket_bookings tb ON tb.id = ci."ticketBookingId"
    WHERE tb."exhibitionId" = ${exhibitionId}
    ${dateRangeClause('ci."scannedAt"', range)}
    GROUP BY day ORDER BY day
  `;
  return rows.map((r) => ({ date: r.day.toISOString().slice(0, 10), count: Number(r.count) }));
}

async function peakEntryHours(exhibitionId: string, range?: DateRange) {
  const rows = await prisma.$queryRaw<{ hour: number; count: bigint | number }[]>`
    SELECT EXTRACT(HOUR FROM ci."scannedAt")::int AS hour, COUNT(*)::int AS count
    FROM check_ins ci
    JOIN ticket_bookings tb ON tb.id = ci."ticketBookingId"
    WHERE tb."exhibitionId" = ${exhibitionId}
    ${dateRangeClause('ci."scannedAt"', range)}
    GROUP BY hour ORDER BY hour
  `;
  return rows.map((r) => ({ hour: Number(r.hour), count: Number(r.count) }));
}


async function linkedEventOrderDaySeries(eventId: string, exhibitionId: string, range?: DateRange) {
  const rows = await prisma.$queryRaw<DaySeriesRow[]>`
    SELECT date_trunc('day', o."createdAt")::date AS day, COUNT(DISTINCT o.id)::int AS count
    FROM event_ticket_orders o
    JOIN event_ticket_reservations r ON r."orderId" = o.id AND r."eventId" = o."eventId"
    JOIN event_ticket_types ett ON ett.id = r."eventTicketTypeId" AND ett."eventId" = o."eventId"
    JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId" AND tt."exhibitionId" = ${exhibitionId}
    JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
    WHERE o."eventId" = ${eventId} AND o.status = 'PAID'
    ${dateRangeClause('o."createdAt"', range)}
    GROUP BY day ORDER BY day
  `;
  return rows.map((r) => ({ date: r.day.toISOString().slice(0, 10), count: Number(r.count) }));
}

async function linkedEventCheckInDaySeries(eventId: string, exhibitionId: string, range?: DateRange) {
  const rows = await prisma.$queryRaw<DaySeriesRow[]>`
    SELECT date_trunc('day', ci."scanned_at")::date AS day, COUNT(*)::int AS count
    FROM event_ticket_check_ins ci
    JOIN event_tickets t ON t.id = ci."event_ticket_id" AND t."event_id" = ci."event_id"
    JOIN event_ticket_orders o ON o.id = t."event_ticket_order_id" AND o."eventId" = t."event_id" AND o.status = 'PAID'
    JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
    JOIN event_ticket_types ett ON ett.id = t."event_ticket_type_id" AND ett."eventId" = ci."event_id"
    JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId" AND tt."exhibitionId" = ${exhibitionId}
    WHERE ci."event_id" = ${eventId} AND t.status = 'USED'
    ${dateRangeClause('ci."scanned_at"', range)}
    GROUP BY day ORDER BY day
  `;
  return rows.map((r) => ({ date: r.day.toISOString().slice(0, 10), count: Number(r.count) }));
}

async function linkedEventPeakEntryHours(eventId: string, exhibitionId: string, range?: DateRange) {
  const rows = await prisma.$queryRaw<{ hour: number; count: bigint | number }[]>`
    SELECT EXTRACT(HOUR FROM ci."scanned_at")::int AS hour, COUNT(*)::int AS count
    FROM event_ticket_check_ins ci
    JOIN event_tickets t ON t.id = ci."event_ticket_id" AND t."event_id" = ci."event_id"
    JOIN event_ticket_orders o ON o.id = t."event_ticket_order_id" AND o."eventId" = t."event_id" AND o.status = 'PAID'
    JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
    JOIN event_ticket_types ett ON ett.id = t."event_ticket_type_id" AND ett."eventId" = ci."event_id"
    JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId" AND tt."exhibitionId" = ${exhibitionId}
    WHERE ci."event_id" = ${eventId} AND t.status = 'USED'
    ${dateRangeClause('ci."scanned_at"', range)}
    GROUP BY hour ORDER BY hour
  `;
  return rows.map((r) => ({ hour: Number(r.hour), count: Number(r.count) }));
}

interface LinkedEventTicketSalesRow {
  ticketTypeId: string;
  sold: bigint | number;
  revenue?: Prisma.Decimal | number | string;
}

async function linkedEventTicketSales(
  eventId: string,
  exhibitionId: string,
  range: DateRange,
  includeRevenue: boolean,
): Promise<LinkedEventTicketSalesRow[]> {
  if (includeRevenue) {
    return prisma.$queryRaw<LinkedEventTicketSalesRow[]>`
      SELECT ett."legacyTicketTypeId" AS "ticketTypeId",
             -- Tickets refunded one by one leave the order PAID but are no longer sold.
             COALESCE(SUM(r.quantity - (SELECT COUNT(*) FROM event_tickets t WHERE t.event_ticket_order_id = o.id AND t.event_ticket_type_id = r."eventTicketTypeId" AND t.status = 'REFUNDED')), 0)::bigint AS sold,
             -- A mixed order's total (fees and tax included), less its refunds, is shared between its types by their subtotals.
             COALESCE(ROUND(SUM(CASE WHEN o.subtotal > 0 THEN (o."totalAmount" - p."refundedAmount") * (r.quantity * r."unitPrice") / o.subtotal ELSE 0 END), 2), 0)::numeric AS revenue
      FROM event_ticket_orders o
      JOIN event_ticket_reservations r ON r."orderId" = o.id AND r."eventId" = o."eventId"
      JOIN event_ticket_types ett ON ett.id = r."eventTicketTypeId" AND ett."eventId" = o."eventId"
      JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId" AND tt."exhibitionId" = ${exhibitionId}
      JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
      WHERE o."eventId" = ${eventId} AND o.status = 'PAID'
      ${dateRangeClause('o."createdAt"', range)}
      GROUP BY ett."legacyTicketTypeId"
    `;
  }

  // Sales volume is operational data; monetary aggregates are deliberately
  // not queried for callers without payment:view.
  return prisma.$queryRaw<LinkedEventTicketSalesRow[]>`
    SELECT ett."legacyTicketTypeId" AS "ticketTypeId",
           COALESCE(SUM(r.quantity - (SELECT COUNT(*) FROM event_tickets t WHERE t.event_ticket_order_id = o.id AND t.event_ticket_type_id = r."eventTicketTypeId" AND t.status = 'REFUNDED')), 0)::bigint AS sold
    FROM event_ticket_orders o
    JOIN event_ticket_reservations r ON r."orderId" = o.id AND r."eventId" = o."eventId"
    JOIN event_ticket_types ett ON ett.id = r."eventTicketTypeId" AND ett."eventId" = o."eventId"
    JOIN ticket_types tt ON tt.id = ett."legacyTicketTypeId" AND tt."exhibitionId" = ${exhibitionId}
    JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded')
    WHERE o."eventId" = ${eventId} AND o.status = 'PAID'
    ${dateRangeClause('o."createdAt"', range)}
    GROUP BY ett."legacyTicketTypeId"
  `;
}

function mergeDaySeries(...series: Array<Array<{ date: string; count: number }>>) {
  const totals = new Map<string, number>();
  for (const rows of series) {
    for (const row of rows) totals.set(row.date, (totals.get(row.date) ?? 0) + row.count);
  }
  return [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count }));
}

function mergeHourSeries(...series: Array<Array<{ hour: number; count: number }>>) {
  const totals = new Map<number, number>();
  for (const rows of series) {
    for (const row of rows) totals.set(row.hour, (totals.get(row.hour) ?? 0) + row.count);
  }
  return [...totals.entries()].sort(([a], [b]) => a - b).map(([hour, count]) => ({ hour, count }));
}

export interface ExhibitionAnalyticsOptions extends DateRange {
  includeRevenue: boolean;
  includeLeads: boolean;
}

export async function getExhibitionAnalytics(exhibitionId: string, opts: ExhibitionAnalyticsOptions) {
  const range: DateRange = { from: opts.from, to: opts.to };
  const bookingCreatedAt: Prisma.DateTimeFilter | undefined =
    opts.from || opts.to ? { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lte: opts.to } : {}) } : undefined;
  const leadCapturedAt: Prisma.DateTimeFilter | undefined = bookingCreatedAt;
  const exhibitionLink = await prisma.exhibition.findUnique({ where: { id: exhibitionId }, select: { eventId: true } });
  const linkedEventId = exhibitionLink?.eventId ?? null;

  const [
    legacyVisitorsOverTime,
    eventVisitorsOverTime,
    legacyCheckInsOverTime,
    eventCheckInsOverTime,
    legacyPeakEntryPeriods,
    eventPeakEntryPeriods,
    ticketTypeSales,
    eventTicketSales,
    stallStats,
    exhibitorsCount,
    ticketRevenueAgg,
    stallRevenueAgg,
    leadsByStatus,
    leadsPerExhibitor,
  ] = await Promise.all([
    daySeries("ticket_bookings", exhibitionId, range),
    linkedEventId ? linkedEventOrderDaySeries(linkedEventId, exhibitionId, range) : Promise.resolve([]),
    checkInDaySeries(exhibitionId, range),
    linkedEventId ? linkedEventCheckInDaySeries(linkedEventId, exhibitionId, range) : Promise.resolve([]),
    peakEntryHours(exhibitionId, range),
    linkedEventId ? linkedEventPeakEntryHours(linkedEventId, exhibitionId, range) : Promise.resolve([]),
    prisma.ticketType.findMany({
      where: { exhibitionId },
      select: {
        id: true,
        name: true,
        price: true,
        quantity: true,
        bookings: { where: { paymentStatus: "paid", ...(bookingCreatedAt ? { createdAt: bookingCreatedAt } : {}) }, select: { quantity: true, amountPaid: true } },
      },
    }),
    linkedEventId ? linkedEventTicketSales(linkedEventId, exhibitionId, range, opts.includeRevenue) : Promise.resolve([]),
    prisma.stall.groupBy({ by: ["status"], where: { exhibitionId }, _count: { _all: true } }),
    prisma.exhibitionExhibitor.count({ where: { exhibitionId, status: "confirmed" } }),
    opts.includeRevenue
      ? prisma.ticketBooking.aggregate({ where: { exhibitionId, paymentStatus: "paid", ...(bookingCreatedAt ? { createdAt: bookingCreatedAt } : {}) }, _sum: { amountPaid: true } })
      : null,
    opts.includeRevenue
      ? prisma.stallBooking.aggregate({ where: { exhibitionId, paymentStatus: "paid", ...(bookingCreatedAt ? { createdAt: bookingCreatedAt } : {}) }, _sum: { amountPaid: true } })
      : null,
    opts.includeLeads
      ? prisma.lead.groupBy({ by: ["status"], where: { exhibitionExhibitor: { exhibitionId }, ...(leadCapturedAt ? { capturedAt: leadCapturedAt } : {}) }, _count: { _all: true } })
      : null,
    opts.includeLeads
      ? prisma.lead.groupBy({ by: ["exhibitionExhibitorId"], where: { exhibitionExhibitor: { exhibitionId }, ...(leadCapturedAt ? { capturedAt: leadCapturedAt } : {}) }, _count: { _all: true } })
      : null,
  ]);

  const visitorsOverTime = mergeDaySeries(legacyVisitorsOverTime, eventVisitorsOverTime);
  const checkInsOverTime = mergeDaySeries(legacyCheckInsOverTime, eventCheckInsOverTime);
  const peakEntryPeriods = mergeHourSeries(legacyPeakEntryPeriods, eventPeakEntryPeriods);
  const eventSalesByTicketType = new Map(eventTicketSales.map((row) => [row.ticketTypeId, row]));
  const ticketSales = ticketTypeSales.map((t) => {
    const eventSales = eventSalesByTicketType.get(t.id);
    return {
      ticketTypeId: t.id,
      name: t.name,
      capacity: t.quantity,
      sold: t.bookings.reduce((sum, b) => sum + b.quantity, 0) + Number(eventSales?.sold ?? 0),
      // Financial fields must honor the caller's payment:view permission.
      revenue: opts.includeRevenue
        ? t.bookings.reduce((sum, b) => sum + Number(b.amountPaid), 0) + Number(eventSales?.revenue ?? 0)
        : null,
    };
  });

  const totalStalls = stallStats.reduce((sum, s) => sum + s._count._all, 0);
  const stallOccupancy = {
    total: totalStalls,
    sold: stallStats.find((s) => s.status === "sold")?._count._all ?? 0,
    reserved: stallStats.find((s) => s.status === "reserved")?._count._all ?? 0,
    available: stallStats.find((s) => s.status === "available")?._count._all ?? 0,
  };

  let leads: { total: number; byStatus: Record<string, number> } | null = null;
  // "leadsPerExhibitor": the complete per-exhibitor breakdown, for
  // reviewing every participant's engagement. "topExhibitors": just the
  // top 5, a quick leaderboard — a distinct, smaller-purpose view rather
  // than the same list restated.
  let leadsBreakdown: { exhibitionExhibitorId: string; name: string; leadCount: number }[] | null = null;
  let topExhibitors: { exhibitionExhibitorId: string; name: string; leadCount: number }[] | null = null;
  if (opts.includeLeads && leadsByStatus && leadsPerExhibitor) {
    const byStatus: Record<string, number> = {};
    for (const row of leadsByStatus) byStatus[row.status] = row._count._all;
    const total = leadsByStatus.reduce((sum, r) => sum + r._count._all, 0);
    leads = { total, byStatus };

    const ranked = [...leadsPerExhibitor].sort((a, b) => b._count._all - a._count._all);
    const participations = await prisma.exhibitionExhibitor.findMany({
      where: { id: { in: ranked.map((r) => r.exhibitionExhibitorId) } },
      select: { id: true, business: { select: { companyName: true } } },
    });
    const nameById = new Map(participations.map((p) => [p.id, p.business.companyName ?? "Unnamed business"]));
    leadsBreakdown = ranked.map((r) => ({
      exhibitionExhibitorId: r.exhibitionExhibitorId,
      name: nameById.get(r.exhibitionExhibitorId) ?? "Unnamed business",
      leadCount: r._count._all,
    }));
    topExhibitors = leadsBreakdown.slice(0, 5);
  }

  const eventTicketRevenue = opts.includeRevenue
    ? eventTicketSales.reduce((sum, row) => sum + Number(row.revenue ?? 0), 0)
    : 0;
  const ticketRevenue = opts.includeRevenue
    ? Number(ticketRevenueAgg?._sum.amountPaid ?? 0) + eventTicketRevenue
    : null;
  const stallRevenue = opts.includeRevenue ? Number(stallRevenueAgg?._sum.amountPaid ?? 0) : null;

  return {
    visitorsOverTime,
    checkInsOverTime,
    peakEntryPeriods,
    ticketSales,
    revenue: opts.includeRevenue ? { ticket: ticketRevenue, stall: stallRevenue, total: (ticketRevenue ?? 0) + (stallRevenue ?? 0) } : null,
    stallOccupancy,
    exhibitorsCount,
    leads,
    leadsPerExhibitor: leadsBreakdown,
    topExhibitors,
  };
}

// -------- Platform-wide dashboard (cross-tenant, platform admin only) --------

export type DashboardGranularity = "day" | "week" | "month";

export interface PlatformDashboardOptions {
  from: Date;
  to: Date;
  granularity: DashboardGranularity;
}

export interface PlatformPeriodMetric {
  current: number;
  previous: number;
  // null when the previous period had zero baseline — a "% change" against
  // zero is undefined, not honestly expressible as a number, so this is
  // left null rather than shown as +∞ or fabricated as 100%.
  changePct: number | null;
}

export interface PlatformAttentionItem {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  context: string;
  timestamp: Date;
  actionLabel: string;
  actionHref: string;
}

export interface PlatformDashboardMetrics {
  range: { from: Date; to: Date; granularity: DashboardGranularity };
  kpis: {
    revenue: PlatformPeriodMetric;
    /** Money actually collected: paid + partially refunded + refunded payments, before refunds. */
    grossRevenue: PlatformPeriodMetric;
    /** Refunded amounts on payments created in the period. */
    refunds: PlatformPeriodMetric;
    /** grossRevenue - refunds. */
    netRevenue: PlatformPeriodMetric;
    /** Platform fee share (Payment.platformRevenueAmount) on collected event payments, before refunds, plus plan fees collected net of refunds. */
    platformEarnings: PlatformPeriodMetric;
    transactions: PlatformPeriodMetric;
    activeExhibitions: { current: number; startingSoon: number };
    organizers: { total: number; active: number };
    exhibitors: { total: number; newInPeriod: number };
    visitors: PlatformPeriodMetric;
  };
  revenueSeries: { date: string; revenue: number; transactions: number }[];
  activityBreakdown: { newOrganizers: number; newExhibitions: number; newExhibitors: number; newVisitors: number };
  exhibitionBreakdown: { status: string; count: number }[];
  topExhibitions: {
    id: string;
    name: string;
    status: string;
    organizerName: string;
    startDate: Date | null;
    exhibitors: number;
    visitors: number;
    revenue: number;
  }[];
  topOrganizers: {
    id: string;
    name: string;
    suspended: boolean;
    exhibitions: number;
    exhibitors: number;
    visitors: number;
    revenue: number;
  }[];
  subscriptions: {
    active: number;
    trialing: number;
    expiringSoon: number;
    expired: number;
    cancelled: number;
    noPlan: number;
  };
  attention: PlatformAttentionItem[];
  recentActivity: {
    id: string;
    action: string;
    entityType: string;
    entityId: string | null;
    actorUserId: string | null;
    actorEmail: string | null;
    createdAt: Date;
  }[];
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

function previousRange(from: Date, to: Date): { from: Date; to: Date } {
  const spanMs = to.getTime() - from.getTime();
  return { from: new Date(from.getTime() - spanMs), to: new Date(from.getTime()) };
}

// Every revenue query below (the time series, top exhibitions, top
// organizers) is built on this SAME "paid revenue by exhibition" union —
// Payment rows with status='paid', reached via TicketBooking.paymentId or
// StallBooking.paymentId — so every widget on the dashboard agrees on what
// "revenue" means. See Payment's own schema comment for why this table
// (not the legacy TicketBooking/StallBooking.amountPaid fields) is the
// source of truth here.
const PAID_REVENUE_BY_EXHIBITION_CTE = Prisma.sql`
  paid AS (
    SELECT tb."exhibitionId" AS exhibition_id, p.amount, p."createdAt"
    FROM payments p JOIN ticket_bookings tb ON tb."paymentId" = p.id
    WHERE p.status = 'paid'
    UNION ALL
    SELECT sb."exhibitionId" AS exhibition_id, p.amount, p."createdAt"
    FROM payments p JOIN stall_bookings sb ON sb."paymentId" = p.id
    WHERE p.status = 'paid'
  )
`;

interface TopExhibitionRow {
  id: string;
  name: string;
  status: string;
  startDate: Date | null;
  organizer_name: string;
  exhibitors: number;
  visitors: number;
  revenue: Prisma.Decimal | number | string;
}

interface TopOrganizerRow {
  id: string;
  name: string;
  suspended: boolean;
  exhibitions: number;
  exhibitors: number;
  visitors: number;
  revenue: Prisma.Decimal | number | string;
}

interface LatestSubscriptionRow {
  status: string;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
}

interface RevenueSeriesRow {
  bucket: Date;
  revenue: Prisma.Decimal | number | string;
  transactions: number;
}

const EXHIBITION_STATUSES = ["draft", "live", "paused", "completed", "cancelled"] as const;

/**
 * People who bought tickets in a period, through either checkout (older bookings paid or part-refunded, Event
 * orders paid). The same rule as the organizer and exhibition sales totals.
 */
async function countBuyersInPeriod(from: Date, to: Date): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*) AS count FROM (
      SELECT "buyerUserId" AS user_id FROM ticket_bookings
       WHERE "buyerUserId" IS NOT NULL AND "paymentStatus" IN ('paid', 'partially_refunded') AND "createdAt" BETWEEN ${from} AND ${to}
      UNION
      SELECT "userId" FROM event_ticket_orders
       WHERE status = 'PAID' AND "createdAt" BETWEEN ${from} AND ${to}
    ) buyers
  `);
  return Number(rows[0]?.count ?? 0);
}

export async function getPlatformDashboard(opts: PlatformDashboardOptions): Promise<PlatformDashboardMetrics> {
  const { from, to, granularity } = opts;
  const prev = previousRange(from, to);
  const now = new Date();
  const soonHorizon = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const startingSoonHorizon = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  const draftApproachingHorizon = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [
    totalOrganizers,
    activeOrganizers,
    activeEventExhibitions,
    activeLegacyExhibitions,
    startingSoonEventCount,
    startingSoonLegacyCount,
    totalExhibitors,
    newExhibitorsInPeriod,
    newOrganizersInPeriod,
    newExhibitionsInPeriod,
    revenueCurrentAgg,
    revenuePreviousAgg,
    transactionsCurrent,
    transactionsPrevious,
    visitorsCurrentRows,
    visitorsPreviousRows,
    revenueSeriesRows,
    exhibitionStatusRows,
    topExhibitionsRows,
    topOrganizersRows,
    subscriptionRows,
    failedPaymentsAgg,
    latestFailedPayment,
    refundsRequestedCount,
    latestRefundRequested,
    kycPendingCount,
    draftApproachingEventCount,
    draftApproachingLegacyCount,
    recentActivityRows,
    collectedCurrentAgg,
    collectedPreviousAgg,
    planRevenueCurrentAgg,
    planRevenuePreviousAgg,
  ] = await Promise.all([
    prisma.organizer.count(),
    prisma.organizer.count({ where: { suspended: false } }),
    // Counted by Event (every event type); legacy exhibitions without an Event are added separately.
    prisma.event.count({ where: { status: "PUBLISHED" } }),
    prisma.exhibition.count({ where: { eventId: null, status: "live" } }),
    prisma.event.count({ where: { status: "PUBLISHED", startDate: { gte: now, lte: startingSoonHorizon } } }),
    prisma.exhibition.count({ where: { eventId: null, status: "live", startDate: { gte: now, lte: startingSoonHorizon } } }),
    prisma.exhibitorBusiness.count(),
    prisma.exhibitorBusiness.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.organizer.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.exhibition.count({ where: { createdAt: { gte: from, lte: to } } }),
    // Event money only (tickets and stalls). Plan purchases are ExhibitTix's
    // own revenue and are counted in platformEarnings, not GMV.
    prisma.payment.aggregate({ where: { status: "paid", createdAt: { gte: from, lte: to }, planPurchase: { is: null }, addOnPurchase: { is: null }, homepageBanner: { is: null } }, _sum: { amount: true } }),
    prisma.payment.aggregate({ where: { status: "paid", createdAt: { gte: prev.from, lte: prev.to }, planPurchase: { is: null }, addOnPurchase: { is: null }, homepageBanner: { is: null } }, _sum: { amount: true } }),
    prisma.payment.count({ where: { status: "paid", createdAt: { gte: from, lte: to }, planPurchase: { is: null }, addOnPurchase: { is: null }, homepageBanner: { is: null } } }),
    prisma.payment.count({ where: { status: "paid", createdAt: { gte: prev.from, lte: prev.to }, planPurchase: { is: null }, addOnPurchase: { is: null }, homepageBanner: { is: null } } }),
    countBuyersInPeriod(from, to),
    countBuyersInPeriod(prev.from, prev.to),
    // Zero-filled via generate_series rather than a plain GROUP BY — a
    // sparse result (only the days/weeks/months that actually had a paid
    // payment) renders as a handful of disconnected points on a line/area
    // chart instead of a continuous series, which reads as broken rather
    // than "quiet." A bucket with no paid payments is correctly 0, not
    // omitted.
    prisma.$queryRaw<RevenueSeriesRow[]>`
      WITH buckets AS (
        SELECT generate_series(
          date_trunc(${granularity}, ${from}::timestamptz),
          date_trunc(${granularity}, ${to}::timestamptz),
          (1 || ' ' || ${granularity})::interval
        ) AS bucket
      )
      SELECT b.bucket::date AS bucket,
        COALESCE(SUM(p.amount), 0) AS revenue,
        COUNT(p.id)::int AS transactions
      FROM buckets b
      LEFT JOIN payments p
        ON p.status = 'paid'
        AND p."createdAt" BETWEEN ${from} AND ${to}
        AND NOT EXISTS (SELECT 1 FROM plan_purchases pp WHERE pp."paymentId" = p.id)
        AND date_trunc(${granularity}, p."createdAt") = b.bucket
      GROUP BY b.bucket
      ORDER BY b.bucket
    `,
    prisma.$queryRaw<{ status: string; count: number }[]>`
      SELECT status, COUNT(*)::int AS count
      FROM (
        SELECT CASE ev.status
          WHEN 'DRAFT' THEN 'draft'
          WHEN 'PUBLISHED' THEN 'live'
          WHEN 'PAUSED' THEN 'paused'
          WHEN 'COMPLETED' THEN 'completed'
          WHEN 'CANCELLED' THEN 'cancelled'
        END AS status
        FROM exhibitions e
        JOIN events ev ON ev.id = e."eventId" AND ev."eventType" = 'EXHIBITION'
        WHERE e."eventId" IS NOT NULL
        UNION ALL
        SELECT e.status::text AS status
        FROM exhibitions e
        WHERE e."eventId" IS NULL
      ) statuses
      WHERE status IS NOT NULL
      GROUP BY status
      ORDER BY status
    `,
    prisma.$queryRaw<TopExhibitionRow[]>`
      WITH ${PAID_REVENUE_BY_EXHIBITION_CTE},
      exhibitor_counts AS (
        SELECT "exhibitionId", COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed
        FROM exhibition_exhibitors GROUP BY "exhibitionId"
      ),
      visitor_counts AS (
        SELECT "exhibitionId", COUNT(DISTINCT "buyerUserId")::int AS visitors
        FROM ticket_bookings WHERE "paymentStatus" = 'paid' AND "buyerUserId" IS NOT NULL
        GROUP BY "exhibitionId"
      )
      SELECT e.id,
        COALESCE(ev.title, e.name) AS name,
        CASE ev.status WHEN 'DRAFT' THEN 'draft' WHEN 'PUBLISHED' THEN 'live' WHEN 'PAUSED' THEN 'paused' WHEN 'COMPLETED' THEN 'completed' WHEN 'CANCELLED' THEN 'cancelled' ELSE e.status::text END AS status,
        COALESCE(ev."startDate", e."startDate") AS "startDate",
        o.name AS organizer_name,
        COALESCE(ec.confirmed, 0) AS exhibitors,
        COALESCE(vc.visitors, 0) AS visitors,
        COALESCE(SUM(paid.amount) FILTER (WHERE paid."createdAt" BETWEEN ${from} AND ${to}), 0) AS revenue
      FROM exhibitions e
      JOIN organizers o ON o.id = e."organizerId"
      LEFT JOIN events ev ON ev.id = e."eventId" AND ev."eventType" = 'EXHIBITION'
      LEFT JOIN paid ON paid.exhibition_id = e.id
      LEFT JOIN exhibitor_counts ec ON ec."exhibitionId" = e.id
      LEFT JOIN visitor_counts vc ON vc."exhibitionId" = e.id
      GROUP BY e.id, o.name, ec.confirmed, vc.visitors, ev.title, ev.status, ev."startDate", e.name, e.status
      ORDER BY revenue DESC
      LIMIT 5
    `,
    prisma.$queryRaw<TopOrganizerRow[]>`
      WITH ${PAID_REVENUE_BY_EXHIBITION_CTE},
      paid_with_org AS (
        SELECT e."organizerId" AS organizer_id, paid.amount, paid."createdAt"
        FROM paid JOIN exhibitions e ON e.id = paid.exhibition_id
      ),
      exhibitor_counts AS (
        SELECT e."organizerId" AS organizer_id, COUNT(DISTINCT ee."exhibitorBusinessId")::int AS exhibitors
        FROM exhibition_exhibitors ee JOIN exhibitions e ON e.id = ee."exhibitionId"
        WHERE ee.status = 'confirmed'
        GROUP BY e."organizerId"
      ),
      visitor_counts AS (
        SELECT e."organizerId" AS organizer_id, COUNT(DISTINCT tb."buyerUserId")::int AS visitors
        FROM ticket_bookings tb JOIN exhibitions e ON e.id = tb."exhibitionId"
        WHERE tb."paymentStatus" = 'paid' AND tb."buyerUserId" IS NOT NULL
        GROUP BY e."organizerId"
      )
      SELECT o.id, o.name, o.suspended,
        COUNT(DISTINCT e.id)::int AS exhibitions,
        COALESCE(ec.exhibitors, 0) AS exhibitors,
        COALESCE(vc.visitors, 0) AS visitors,
        COALESCE(SUM(p.amount) FILTER (WHERE p."createdAt" BETWEEN ${from} AND ${to}), 0) AS revenue
      FROM organizers o
      LEFT JOIN exhibitions e ON e."organizerId" = o.id
      LEFT JOIN paid_with_org p ON p.organizer_id = o.id
      LEFT JOIN exhibitor_counts ec ON ec.organizer_id = o.id
      LEFT JOIN visitor_counts vc ON vc.organizer_id = o.id
      GROUP BY o.id, ec.exhibitors, vc.visitors
      ORDER BY revenue DESC
      LIMIT 5
    `,
    // Subscription is a HISTORY table (many rows per organizer over time) —
    // DISTINCT ON picks only each organizer's latest row, which is the only
    // one that reflects their current subscription state.
    prisma.$queryRaw<LatestSubscriptionRow[]>`
      SELECT DISTINCT ON (s."organizerId") s.status, s."trialEndsAt", s."currentPeriodEnd"
      FROM subscriptions s
      ORDER BY s."organizerId", s."createdAt" DESC
    `,
    prisma.payment.aggregate({
      where: { status: "failed", createdAt: { gte: last24h } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.payment.findFirst({ where: { status: "failed" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.refund.count({ where: { status: "REQUESTED" } }),
    prisma.refund.findFirst({ where: { status: "REQUESTED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.organizer.count({ where: { kycStatus: "pending" } }),
    prisma.event.count({ where: { status: "DRAFT", startDate: { gte: now, lte: draftApproachingHorizon } } }),
    prisma.exhibition.count({ where: { eventId: null, status: "draft", startDate: { gte: now, lte: draftApproachingHorizon } } }),
    prisma.auditLog.findMany({
      take: 20,
      orderBy: { createdAt: "desc" },
      include: { actorUser: { select: { email: true } } },
    }),
    prisma.payment.aggregate({
      where: { status: { in: ["paid", "partially_refunded", "refunded"] }, createdAt: { gte: from, lte: to }, planPurchase: { is: null }, addOnPurchase: { is: null }, homepageBanner: { is: null } },
      _sum: { amount: true, refundedAmount: true, platformRevenueAmount: true },
    }),
    prisma.payment.aggregate({
      where: { status: { in: ["paid", "partially_refunded", "refunded"] }, createdAt: { gte: prev.from, lte: prev.to }, planPurchase: { is: null }, addOnPurchase: { is: null }, homepageBanner: { is: null } },
      _sum: { amount: true, refundedAmount: true, platformRevenueAmount: true },
    }),
    // Plan fees and banner fees ExhibitTix collected (net of refunds) count toward platform earnings.
    prisma.payment.aggregate({
      where: { status: { in: ["paid", "partially_refunded", "refunded"] }, createdAt: { gte: from, lte: to }, OR: [{ planPurchase: { isNot: null } }, { addOnPurchase: { isNot: null } }, { homepageBanner: { isNot: null } }] },
      _sum: { platformRevenueAmount: true, refundedAmount: true },
    }),
    prisma.payment.aggregate({
      where: { status: { in: ["paid", "partially_refunded", "refunded"] }, createdAt: { gte: prev.from, lte: prev.to }, OR: [{ planPurchase: { isNot: null } }, { addOnPurchase: { isNot: null } }, { homepageBanner: { isNot: null } }] },
      _sum: { platformRevenueAmount: true, refundedAmount: true },
    }),
  ]);

  const revenueCurrent = Number(revenueCurrentAgg._sum.amount ?? 0);
  const revenuePrevious = Number(revenuePreviousAgg._sum.amount ?? 0);
  const grossCurrent = Number(collectedCurrentAgg._sum.amount ?? 0);
  const grossPrevious = Number(collectedPreviousAgg._sum.amount ?? 0);
  const refundsCurrent = Number(collectedCurrentAgg._sum.refundedAmount ?? 0);
  const refundsPrevious = Number(collectedPreviousAgg._sum.refundedAmount ?? 0);
  const netCurrent = grossCurrent - refundsCurrent;
  const netPrevious = grossPrevious - refundsPrevious;
  const planEarnings = (agg: { _sum: { platformRevenueAmount: unknown; refundedAmount: unknown } }) =>
    Number(agg._sum.platformRevenueAmount ?? 0) - Number(agg._sum.refundedAmount ?? 0);
  const earningsCurrent = Number(collectedCurrentAgg._sum.platformRevenueAmount ?? 0) + planEarnings(planRevenueCurrentAgg);
  const earningsPrevious = Number(collectedPreviousAgg._sum.platformRevenueAmount ?? 0) + planEarnings(planRevenuePreviousAgg);
  const [topExhibitionSales, topOrganizerSales] = await Promise.all([
    exhibitionSalesTotals(topExhibitionsRows.map((r) => r.id)),
    organizerSalesTotals(topOrganizersRows.map((r) => r.id)),
  ]);
  const visitorsCurrent = visitorsCurrentRows;
  const visitorsPrevious = visitorsPreviousRows;

  const activeExhibitionsCurrent = activeEventExhibitions + activeLegacyExhibitions;
  const startingSoonCount = startingSoonEventCount + startingSoonLegacyCount;
  const draftApproachingCount = draftApproachingEventCount + draftApproachingLegacyCount;
  const exhibitionCountByStatus = new Map(exhibitionStatusRows.map((r) => [r.status, Number(r.count)]));
  const exhibitionBreakdown = EXHIBITION_STATUSES.map((status) => ({ status, count: exhibitionCountByStatus.get(status) ?? 0 }));

  let subActive = 0;
  let subTrialing = 0;
  let subExpired = 0;
  let subCancelled = 0;
  let subExpiringSoon = 0;
  for (const s of subscriptionRows) {
    if (s.status === "active") subActive++;
    else if (s.status === "trialing") subTrialing++;
    else if (s.status === "expired") subExpired++;
    else if (s.status === "cancelled") subCancelled++;

    if (s.status === "active" || s.status === "trialing") {
      const endDate = s.status === "trialing" ? s.trialEndsAt : s.currentPeriodEnd;
      if (endDate && endDate >= now && endDate <= soonHorizon) subExpiringSoon++;
    }
  }
  const noPlan = Math.max(0, totalOrganizers - subscriptionRows.length);

  const failedPaymentsCount = failedPaymentsAgg._count._all;
  const attention: PlatformAttentionItem[] = [];
  if (failedPaymentsCount > 0) {
    attention.push({
      id: "failed-payments",
      severity: "critical",
      title: "Payments failing",
      context: `${failedPaymentsCount} payment${failedPaymentsCount === 1 ? "" : "s"} failed in the last 24 hours (₹${Number(
        failedPaymentsAgg._sum.amount ?? 0
      ).toLocaleString("en-IN")} attempted)`,
      timestamp: latestFailedPayment?.createdAt ?? now,
      actionLabel: "View payments",
      actionHref: "/platform/payments",
    });
  }
  if (refundsRequestedCount > 0) {
    attention.push({
      id: "refunds-requested",
      severity: "warning",
      title: "Refunds awaiting action",
      context: `${refundsRequestedCount} refund request${refundsRequestedCount === 1 ? "" : "s"} still pending`,
      timestamp: latestRefundRequested?.createdAt ?? now,
      actionLabel: "View payments",
      actionHref: "/platform/payments",
    });
  }
  if (subExpiringSoon > 0) {
    attention.push({
      id: "subscriptions-expiring",
      severity: "warning",
      title: "Subscriptions expiring soon",
      context: `${subExpiringSoon} organizer subscription${subExpiringSoon === 1 ? "" : "s"} expiring within 7 days`,
      timestamp: now,
      actionLabel: "Review organizers",
      actionHref: "/platform/organizers",
    });
  }
  if (subExpired > 0) {
    attention.push({
      id: "subscriptions-expired",
      severity: "warning",
      title: "Expired subscriptions",
      context: `${subExpired} organizer subscription${subExpired === 1 ? "" : "s"} expired`,
      timestamp: now,
      actionLabel: "Review organizers",
      actionHref: "/platform/organizers",
    });
  }
  if (kycPendingCount > 0) {
    attention.push({
      id: "kyc-pending",
      severity: "info",
      title: "Organizer verification pending",
      context: `${kycPendingCount} organizer${kycPendingCount === 1 ? "" : "s"} awaiting KYC verification`,
      timestamp: now,
      actionLabel: "Review organizers",
      actionHref: "/platform/organizers",
    });
  }
  if (draftApproachingCount > 0) {
    attention.push({
      id: "draft-exhibitions-approaching",
      severity: "warning",
      title: "Exhibitions not yet published",
      context: `${draftApproachingCount} exhibition${draftApproachingCount === 1 ? "" : "s"} start within 3 days but ${
        draftApproachingCount === 1 ? "is" : "are"
      } still in draft`,
      timestamp: now,
      actionLabel: "Review exhibitions",
      actionHref: "/platform/exhibitions",
    });
  }
  attention.push(...(await pendingDutyAttention(now.getTime())));
  const severityRank = { critical: 0, warning: 1, info: 2 } as const;
  attention.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || b.timestamp.getTime() - a.timestamp.getTime());

  return {
    range: { from, to, granularity },
    kpis: {
      revenue: { current: revenueCurrent, previous: revenuePrevious, changePct: pctChange(revenueCurrent, revenuePrevious) },
      grossRevenue: { current: grossCurrent, previous: grossPrevious, changePct: pctChange(grossCurrent, grossPrevious) },
      refunds: { current: refundsCurrent, previous: refundsPrevious, changePct: pctChange(refundsCurrent, refundsPrevious) },
      netRevenue: { current: netCurrent, previous: netPrevious, changePct: pctChange(netCurrent, netPrevious) },
      platformEarnings: { current: earningsCurrent, previous: earningsPrevious, changePct: pctChange(earningsCurrent, earningsPrevious) },
      transactions: { current: transactionsCurrent, previous: transactionsPrevious, changePct: pctChange(transactionsCurrent, transactionsPrevious) },
      activeExhibitions: { current: activeExhibitionsCurrent, startingSoon: startingSoonCount },
      organizers: { total: totalOrganizers, active: activeOrganizers },
      exhibitors: { total: totalExhibitors, newInPeriod: newExhibitorsInPeriod },
      visitors: { current: visitorsCurrent, previous: visitorsPrevious, changePct: pctChange(visitorsCurrent, visitorsPrevious) },
    },
    revenueSeries: revenueSeriesRows.map((r) => ({
      date: r.bucket.toISOString().slice(0, 10),
      revenue: Number(r.revenue),
      transactions: Number(r.transactions),
    })),
    activityBreakdown: {
      newOrganizers: newOrganizersInPeriod,
      newExhibitions: newExhibitionsInPeriod,
      newExhibitors: newExhibitorsInPeriod,
      newVisitors: visitorsCurrent,
    },
    exhibitionBreakdown,
    topExhibitions: topExhibitionsRows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      organizerName: r.organizer_name,
      startDate: r.startDate,
      exhibitors: Number(r.exhibitors),
      visitors: exhibitionSalesOf(topExhibitionSales, r.id).visitors,
      revenue: Number(r.revenue),
    })),
    topOrganizers: topOrganizersRows.map((r) => ({
      id: r.id,
      name: r.name,
      suspended: r.suspended,
      // Every event the organizer runs (exhibitions and other event types), and buyers from both checkouts.
      exhibitions: salesOf(topOrganizerSales, r.id).events,
      exhibitors: Number(r.exhibitors),
      visitors: salesOf(topOrganizerSales, r.id).visitors,
      revenue: Number(r.revenue),
    })),
    subscriptions: {
      active: subActive,
      trialing: subTrialing,
      expiringSoon: subExpiringSoon,
      expired: subExpired,
      cancelled: subCancelled,
      noPlan,
    },
    attention,
    recentActivity: recentActivityRows.map((r) => ({
      id: r.id,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      actorUserId: r.actorUserId,
      actorEmail: r.actorUser?.email ?? null,
      createdAt: r.createdAt,
    })),
  };
}

// -------- Exhibitor-side analytics (their own leads only) --------

export async function getExhibitorAnalytics(
  exhibitorBusinessId: string,
  range?: DateRange,
  db: Pick<Prisma.TransactionClient, "lead"> = prisma,
) {
  const where: Prisma.LeadWhereInput = {
    exhibitionExhibitor: { exhibitorBusinessId },
    ...(range?.from || range?.to
      ? { capturedAt: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } }
      : {}),
  };

  const [byStatus, followUpsDue, leads] = await Promise.all([
    db.lead.groupBy({ by: ["status"], where, _count: { _all: true } }),
    db.lead.count({
      where: { ...where, followUpDate: { lte: new Date() }, status: { notIn: ["converted", "lost"] } },
    }),
    db.lead.findMany({ where, select: { id: true, ticketBookingId: true, visitorEmail: true, visitorPhone: true } }),
  ]);

  const total = byStatus.reduce((sum, r) => sum + r._count._all, 0);
  const newLeads = byStatus.find((r) => r.status === "new")?._count._all ?? 0;
  const contactedLeads = byStatus.find((r) => r.status === "contacted")?._count._all ?? 0;
  const convertedLeads = byStatus.find((r) => r.status === "converted")?._count._all ?? 0;
  const lostLeads = byStatus.find((r) => r.status === "lost")?._count._all ?? 0;
  const closed = convertedLeads + lostLeads;
  const conversionRate = closed > 0 ? convertedLeads / closed : 0;

  // A visitor is identified by their ticket booking when scanned, or by
  // email/phone for a manually-captured lead with no ticket-holder account
  // — de-duplicated so the same visitor met twice isn't double-counted. A
  // lead with none of those (shouldn't happen — capture requires at least
  // one) falls back to its own id rather than colliding with others.
  const visitorKeys = new Set(leads.map((l) => l.ticketBookingId ?? l.visitorEmail ?? l.visitorPhone ?? l.id));

  return {
    totalLeads: total,
    newLeads,
    contactedLeads,
    convertedLeads,
    lostLeads,
    conversionRate,
    followUpsDue,
    visitorsInteractedWith: visitorKeys.size,
  };
}
