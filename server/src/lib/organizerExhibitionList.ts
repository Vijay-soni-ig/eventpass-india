import { Prisma, type ExhibitionStatus } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * The organizer's Exhibitions list: one page of exhibitions with what each has sold.
 *
 * Tickets for an exhibition are sold two ways: older ticket_bookings on the
 * exhibition itself, and orders on its linked event (whose ticket types mirror
 * the exhibition's). Both count. Revenue is what was paid after discounts, less
 * refunds, the same definition the Tickets and Payments screens use.
 */

export const EXHIBITION_LIST_VIEWS = ["all", "live", "draft", "paused", "completed", "cancelled", "archived"] as const;
export type ExhibitionListView = (typeof EXHIBITION_LIST_VIEWS)[number];

export const EXHIBITION_LIST_SORTS = ["createdAt_desc", "startDate_asc", "startDate_desc", "name_asc"] as const;
export type ExhibitionListSort = (typeof EXHIBITION_LIST_SORTS)[number];

export interface ExhibitionListQuery {
  view: ExhibitionListView;
  search?: string;
  sort: ExhibitionListSort;
  page: number;
  pageSize: number;
}

export interface ExhibitionListRow {
  id: string;
  name: string;
  status: ExhibitionStatus;
  archived: boolean;
  category: string | null;
  venue: string | null;
  city: string | null;
  startDate: Date | null;
  endDate: Date | null;
  eventId: string | null;
  ticketsSold: number;
  /** Null for members who may not see payments. */
  revenue: number | null;
  stalls: { total: number; booked: number; reserved: number };
  exhibitors: { confirmed: number; toReview: number };
  /** What a draft still needs before it can go live; empty once it is ready. */
  missing: string[];
}

export type ExhibitionListCounts = Record<ExhibitionListView, number>;

const archivedWhere: Prisma.ExhibitionWhereInput = { event: { archivedAt: { not: null } } };
const activeWhere: Prisma.ExhibitionWhereInput = { OR: [{ eventId: null }, { event: { archivedAt: null } }] };

function orderBy(sort: ExhibitionListSort): Prisma.ExhibitionOrderByWithRelationInput[] {
  switch (sort) {
    case "startDate_asc":
      return [{ startDate: { sort: "asc", nulls: "last" } }, { name: "asc" }, { id: "asc" }];
    case "startDate_desc":
      return [{ startDate: { sort: "desc", nulls: "last" } }, { name: "asc" }, { id: "asc" }];
    case "name_asc":
      return [{ name: "asc" }, { id: "asc" }];
    default:
      return [{ createdAt: "desc" }, { id: "asc" }];
  }
}

/** The same fields the server requires before an exhibition may go live. */
export function missingBeforeLive(exhibition: { name: string; startDate: Date | null; endDate: Date | null; venue: string | null; city: string | null }): string[] {
  const missing: string[] = [];
  if (!exhibition.name.trim()) missing.push("name");
  if (!exhibition.startDate) missing.push("start date");
  if (!exhibition.endDate) missing.push("end date");
  if (!exhibition.venue?.trim()) missing.push("venue");
  if (!exhibition.city?.trim()) missing.push("city");
  return missing;
}

const money = (value: Prisma.Decimal | number | string | null | undefined) => Number(value ?? 0);
const round2 = (value: number) => Math.round(value * 100) / 100;

export async function listOrganizerExhibitions(
  organizerIds: string[],
  moneyOrganizerIds: string[],
  query: ExhibitionListQuery,
): Promise<{ exhibitions: ExhibitionListRow[]; total: number; counts: ExhibitionListCounts }> {
  const emptyCounts = Object.fromEntries(EXHIBITION_LIST_VIEWS.map((view) => [view, 0])) as ExhibitionListCounts;
  if (organizerIds.length === 0) return { exhibitions: [], total: 0, counts: emptyCounts };

  const owned: Prisma.ExhibitionWhereInput = { organizerId: { in: organizerIds } };
  const search = query.search?.trim();
  const searchWhere: Prisma.ExhibitionWhereInput = search
    ? {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { city: { contains: search, mode: "insensitive" } },
          { venue: { contains: search, mode: "insensitive" } },
        ],
      }
    : {};
  const viewWhere: Prisma.ExhibitionWhereInput =
    query.view === "archived" ? archivedWhere : query.view === "all" ? activeWhere : { AND: [activeWhere, { status: query.view }] };
  const where: Prisma.ExhibitionWhereInput = { AND: [owned, viewWhere, searchWhere] };

  const [total, page, byStatus, archivedCount] = await Promise.all([
    prisma.exhibition.count({ where }),
    prisma.exhibition.findMany({
      where,
      orderBy: orderBy(query.sort),
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true, organizerId: true, name: true, status: true, category: true, venue: true, city: true,
        startDate: true, endDate: true, eventId: true, event: { select: { archivedAt: true } },
      },
    }),
    prisma.exhibition.groupBy({ by: ["status"], where: { AND: [owned, activeWhere] }, _count: { _all: true } }),
    prisma.exhibition.count({ where: { AND: [owned, archivedWhere] } }),
  ]);

  const counts = { ...emptyCounts, archived: archivedCount };
  for (const row of byStatus) {
    counts[row.status] = row._count._all;
    counts.all += row._count._all;
  }
  if (page.length === 0) return { exhibitions: [], total, counts };

  const ids = page.map((exhibition) => exhibition.id);
  const eventIds = page.flatMap((exhibition) => (exhibition.eventId ? [exhibition.eventId] : []));
  const [legacyTickets, eventSold, eventRefundedSingly, eventRevenue, stalls, stallRevenue, exhibitors] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string; sold: bigint; gross: Prisma.Decimal; refunded: Prisma.Decimal }>>`
      SELECT b."exhibitionId" AS id,
             COALESCE(SUM(b.quantity) FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded')), 0)::bigint AS sold,
             COALESCE(SUM(b."amountPaid") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric AS gross,
             COALESCE(SUM(p."refundedAmount") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric AS refunded
        FROM ticket_bookings b
        LEFT JOIN payments p ON p.id = b."paymentId"
       WHERE b."exhibitionId" IN (${Prisma.join(ids)})
       GROUP BY b."exhibitionId"
    `,
    eventIds.length
      ? prisma.$queryRaw<Array<{ id: string; sold: bigint }>>`
          SELECT o."eventId" AS id, COALESCE(SUM(r.quantity), 0)::bigint AS sold
            FROM event_ticket_orders o
            JOIN event_ticket_reservations r ON r."orderId" = o.id AND r."eventId" = o."eventId"
           WHERE o."eventId" IN (${Prisma.join(eventIds)}) AND o.status = 'PAID'
           GROUP BY o."eventId"
        `
      : Promise.resolve([]),
    // Tickets refunded one by one leave their order PAID; they are no longer sold.
    eventIds.length
      ? prisma.$queryRaw<Array<{ id: string; count: bigint }>>`
          SELECT o."eventId" AS id, COUNT(*)::bigint AS count
            FROM event_tickets t
            JOIN event_ticket_orders o ON o.id = t.event_ticket_order_id
           WHERE o."eventId" IN (${Prisma.join(eventIds)}) AND o.status = 'PAID' AND t.status = 'REFUNDED'
           GROUP BY o."eventId"
        `
      : Promise.resolve([]),
    eventIds.length
      ? prisma.$queryRaw<Array<{ id: string; gross: Prisma.Decimal; refunded: Prisma.Decimal }>>`
          SELECT o."eventId" AS id,
                 COALESCE(SUM(o."totalAmount"), 0)::numeric AS gross,
                 COALESCE(SUM(p."refundedAmount"), 0)::numeric AS refunded
            FROM event_ticket_orders o
            JOIN payments p ON p.id = o."paymentId" AND p.status IN ('paid', 'partially_refunded', 'refunded')
           WHERE o."eventId" IN (${Prisma.join(eventIds)}) AND o.status IN ('PAID', 'REFUNDED')
           GROUP BY o."eventId"
        `
      : Promise.resolve([]),
    prisma.stall.groupBy({ by: ["exhibitionId", "status"], where: { exhibitionId: { in: ids } }, _count: { _all: true } }),
    prisma.$queryRaw<Array<{ id: string; gross: Prisma.Decimal; refunded: Prisma.Decimal }>>`
      SELECT b."exhibitionId" AS id,
             COALESCE(SUM(b."amountPaid") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric AS gross,
             COALESCE(SUM(p."refundedAmount") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric AS refunded
        FROM stall_bookings b
        LEFT JOIN payments p ON p.id = b."paymentId"
       WHERE b."exhibitionId" IN (${Prisma.join(ids)})
       GROUP BY b."exhibitionId"
    `,
    prisma.exhibitionExhibitor.groupBy({
      by: ["exhibitionId", "status"],
      where: { exhibitionId: { in: ids }, status: { in: ["confirmed", "applied"] } },
      _count: { _all: true },
    }),
  ]);

  const legacyById = new Map(legacyTickets.map((row) => [row.id, row]));
  const eventSoldById = new Map(eventSold.map((row) => [row.id, Number(row.sold)]));
  const refundedSinglyById = new Map(eventRefundedSingly.map((row) => [row.id, Number(row.count)]));
  const eventRevenueById = new Map(eventRevenue.map((row) => [row.id, money(row.gross) - money(row.refunded)]));
  const stallRevenueById = new Map(stallRevenue.map((row) => [row.id, money(row.gross) - money(row.refunded)]));
  const showMoney = new Set(moneyOrganizerIds);

  const exhibitions = page.map((exhibition): ExhibitionListRow => {
    const legacy = legacyById.get(exhibition.id);
    const eventId = exhibition.eventId;
    const eventTickets = eventId ? (eventSoldById.get(eventId) ?? 0) - (refundedSinglyById.get(eventId) ?? 0) : 0;
    const stallCount = (status: string) =>
      stalls.find((row) => row.exhibitionId === exhibition.id && row.status === status)?._count._all ?? 0;
    const exhibitorCount = (status: string) =>
      exhibitors.find((row) => row.exhibitionId === exhibition.id && row.status === status)?._count._all ?? 0;
    const revenue =
      money(legacy?.gross) - money(legacy?.refunded) +
      (eventId ? (eventRevenueById.get(eventId) ?? 0) : 0) +
      (stallRevenueById.get(exhibition.id) ?? 0);
    return {
      id: exhibition.id,
      name: exhibition.name,
      status: exhibition.status,
      archived: Boolean(exhibition.event?.archivedAt),
      category: exhibition.category,
      venue: exhibition.venue,
      city: exhibition.city,
      startDate: exhibition.startDate,
      endDate: exhibition.endDate,
      eventId,
      ticketsSold: Number(legacy?.sold ?? 0) + eventTickets,
      revenue: showMoney.has(exhibition.organizerId) ? round2(revenue) : null,
      stalls: {
        total: stalls.filter((row) => row.exhibitionId === exhibition.id).reduce((sum, row) => sum + row._count._all, 0),
        booked: stallCount("sold"),
        reserved: stallCount("reserved"),
      },
      exhibitors: { confirmed: exhibitorCount("confirmed"), toReview: exhibitorCount("applied") },
      missing: exhibition.status === "draft" ? missingBeforeLive(exhibition) : [],
    };
  });

  return { exhibitions, total, counts };
}

/**
 * What an exhibition holds that deleting it would destroy: bookings and their
 * payments, exhibitor applications, and orders or registrations on its event.
 * Any of these means the exhibition is archived instead.
 */
export async function exhibitionDeleteBlockers(exhibitionId: string, eventId: string | null): Promise<string[]> {
  const [ticketBookings, stallBookings, exhibitors, orders, registrations] = await Promise.all([
    prisma.ticketBooking.count({ where: { exhibitionId } }),
    prisma.stallBooking.count({ where: { exhibitionId } }),
    prisma.exhibitionExhibitor.count({ where: { exhibitionId } }),
    eventId ? prisma.eventTicketOrder.count({ where: { eventId } }) : 0,
    eventId ? prisma.eventRegistration.count({ where: { eventId } }) : 0,
  ]);
  const blockers: string[] = [];
  if (ticketBookings + orders > 0) blockers.push("ticket orders");
  if (stallBookings > 0) blockers.push("stall bookings");
  if (exhibitors > 0) blockers.push("exhibitor applications");
  if (registrations > 0) blockers.push("registrations");
  return blockers;
}
