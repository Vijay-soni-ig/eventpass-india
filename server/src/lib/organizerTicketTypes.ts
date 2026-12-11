import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * The organizer's Tickets list: every ticket type across their events, with
 * what has sold.
 *
 * Conferences and other events keep their types as `event_ticket_types`.
 * Exhibitions keep theirs as `ticket_types`; each is mirrored onto the
 * exhibition's linked event (`legacyTicketTypeId`), which is what the checkout
 * sells. An exhibition type therefore counts its older bookings plus the
 * orders on its mirror.
 *
 * Revenue is what buyers paid (after promo discounts) minus refunds — the same
 * figure the event overview and analytics show as net ticket revenue. A mixed
 * order's total and refunds are shared between its types by their subtotals.
 */

export type TicketTypeSaleStatus = "on_sale" | "scheduled" | "ended" | "sold_out" | "off";

export type OrganizerTicketTypeRow = {
  /** "event:<eventTicketTypeId>" or "exhibition:<ticketTypeId>" — unique across both kinds. */
  key: string;
  kind: "event" | "exhibition";
  name: string;
  eventName: string;
  eventId: string | null;
  exhibitionId: string | null;
  price: number;
  currency: string;
  taxPercent: number;
  capacity: number;
  sold: number;
  held: number;
  remaining: number;
  /** Null when the user may not see money for this organizer. */
  revenue: number | null;
  status: TicketTypeSaleStatus;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  /** Where the type is edited. */
  managePath: string;
};

type Sales = { sold: number; held: number; revenue: number };
const NO_SALES: Sales = { sold: 0, held: 0, revenue: 0 };

type EventSalesRow = { id: string; sold: bigint | number; held: bigint | number; gross: Prisma.Decimal | number | string; refunded: Prisma.Decimal | number | string };
type LegacySalesRow = { id: string; sold: bigint | number; gross: Prisma.Decimal | number | string; refunded: Prisma.Decimal | number | string };

export async function eventTypeSales(typeIds: string[], now: Date): Promise<Map<string, Sales>> {
  if (typeIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<EventSalesRow[]>`
    SELECT r."eventTicketTypeId" AS id,
           COALESCE(SUM(r.quantity) FILTER (WHERE o.status = 'PAID'), 0)::bigint AS sold,
           COALESCE(SUM(r.quantity) FILTER (
             WHERE r.status = 'ACTIVE' AND r."expiresAt" > ${now} AND (o.id IS NULL OR o.status <> 'PAID')
           ), 0)::bigint AS held,
           COALESCE(SUM(
             CASE WHEN o.status IN ('PAID', 'REFUNDED') AND p.status IN ('paid', 'partially_refunded', 'refunded') AND o.subtotal > 0
                  THEN o."totalAmount" * (r.quantity * r."unitPrice") / o.subtotal ELSE 0 END
           ), 0)::numeric AS gross,
           COALESCE(SUM(
             CASE WHEN o.status IN ('PAID', 'REFUNDED') AND o.subtotal > 0
                  THEN p."refundedAmount" * (r.quantity * r."unitPrice") / o.subtotal ELSE 0 END
           ), 0)::numeric AS refunded
      FROM event_ticket_reservations r
      LEFT JOIN event_ticket_orders o ON o.id = r."orderId"
      LEFT JOIN payments p ON p.id = o."paymentId"
     WHERE r."eventTicketTypeId" IN (${Prisma.join(typeIds)})
     GROUP BY r."eventTicketTypeId"
  `;
  // Tickets refunded one by one leave their order PAID; they are no longer sold.
  const refundedSingly = await prisma.$queryRaw<Array<{ id: string; count: bigint }>>`
    SELECT t.event_ticket_type_id AS id, COUNT(*)::bigint AS count
      FROM event_tickets t
      JOIN event_ticket_orders o ON o.id = t.event_ticket_order_id
     WHERE t.event_ticket_type_id IN (${Prisma.join(typeIds)})
       AND t.status = 'REFUNDED'
       AND o.status = 'PAID'
     GROUP BY t.event_ticket_type_id
  `;
  const refundedById = new Map(refundedSingly.map((row) => [row.id, Number(row.count)]));
  return new Map(rows.map((row) => [row.id, {
    sold: Number(row.sold) - (refundedById.get(row.id) ?? 0),
    held: Number(row.held),
    revenue: Number(row.gross) - Number(row.refunded),
  }]));
}

export async function legacyTypeSales(typeIds: string[]): Promise<Map<string, Sales>> {
  if (typeIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<LegacySalesRow[]>`
    SELECT b."ticketTypeId" AS id,
           COALESCE(SUM(b.quantity) FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded')), 0)::bigint AS sold,
           COALESCE(SUM(b."amountPaid") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric AS gross,
           COALESCE(SUM(p."refundedAmount") FILTER (WHERE b."paymentStatus" IN ('paid', 'partially_refunded', 'refunded')), 0)::numeric AS refunded
      FROM ticket_bookings b
      LEFT JOIN payments p ON p.id = b."paymentId"
     WHERE b."ticketTypeId" IN (${Prisma.join(typeIds)})
     GROUP BY b."ticketTypeId"
  `;
  return new Map(rows.map((row) => [row.id, { sold: Number(row.sold), held: 0, revenue: Number(row.gross) - Number(row.refunded) }]));
}

export function saleStatus(input: {
  off: boolean;
  closed: boolean;
  capacity: number;
  sold: number;
  held: number;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  now: Date;
}): TicketTypeSaleStatus {
  if (input.off) return "off";
  if (input.closed || (input.saleEndsAt && input.saleEndsAt <= input.now)) return "ended";
  if (input.capacity > 0 && input.sold + input.held >= input.capacity) return "sold_out";
  if (input.saleStartsAt && input.saleStartsAt > input.now) return "scheduled";
  return "on_sale";
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export async function listOrganizerTicketTypes(organizerIds: string[], moneyOrganizerIds: string[], now = new Date()): Promise<OrganizerTicketTypeRow[]> {
  if (organizerIds.length === 0) return [];
  const showMoney = new Set(moneyOrganizerIds);

  const [eventTypes, exhibitionTypes] = await Promise.all([
    prisma.eventTicketType.findMany({
      where: {
        legacyTicketTypeId: null,
        status: { not: "ARCHIVED" },
        event: { organizerId: { in: organizerIds }, archivedAt: null, exhibition: { is: null } },
      },
      include: { event: { select: { id: true, title: true, organizerId: true, status: true } } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
    prisma.ticketType.findMany({
      where: { exhibition: { organizerId: { in: organizerIds }, OR: [{ eventId: null }, { event: { archivedAt: null } }] } },
      include: {
        exhibition: { select: { id: true, name: true, organizerId: true, status: true, event: { select: { status: true } } } },
        eventTicketType: { select: { id: true, status: true, saleStartsAt: true, saleEndsAt: true, currency: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const mirrorIds = exhibitionTypes.flatMap((type) => (type.eventTicketType ? [type.eventTicketType.id] : []));
  const [eventSales, legacySales] = await Promise.all([
    eventTypeSales([...eventTypes.map((type) => type.id), ...mirrorIds], now),
    legacyTypeSales(exhibitionTypes.map((type) => type.id)),
  ]);

  const rows: OrganizerTicketTypeRow[] = [];
  for (const type of eventTypes) {
    const sales = eventSales.get(type.id) ?? NO_SALES;
    rows.push({
      key: `event:${type.id}`,
      kind: "event",
      name: type.name,
      eventName: type.event.title,
      eventId: type.event.id,
      exhibitionId: null,
      price: Number(type.price),
      currency: type.currency,
      taxPercent: 0,
      capacity: type.capacity,
      sold: sales.sold,
      held: sales.held,
      remaining: Math.max(0, type.capacity - sales.sold - sales.held),
      revenue: showMoney.has(type.event.organizerId) ? round2(sales.revenue) : null,
      status: saleStatus({
        off: type.status !== "ACTIVE",
        closed: type.event.status === "CANCELLED" || type.event.status === "COMPLETED",
        capacity: type.capacity,
        sold: sales.sold,
        held: sales.held,
        saleStartsAt: type.saleStartsAt,
        saleEndsAt: type.saleEndsAt,
        now,
      }),
      saleStartsAt: type.saleStartsAt,
      saleEndsAt: type.saleEndsAt,
      managePath: `/organizer/events/${type.event.id}/tickets`,
    });
  }

  for (const type of exhibitionTypes) {
    const mirror = type.eventTicketType;
    const legacy = legacySales.get(type.id) ?? NO_SALES;
    const modern = (mirror && eventSales.get(mirror.id)) || NO_SALES;
    const sold = legacy.sold + modern.sold;
    const held = modern.held;
    const exhibitionClosed = type.exhibition.status === "completed" || type.exhibition.status === "cancelled"
      || type.exhibition.event?.status === "CANCELLED" || type.exhibition.event?.status === "COMPLETED";
    rows.push({
      key: `exhibition:${type.id}`,
      kind: "exhibition",
      name: type.name,
      eventName: type.exhibition.name,
      eventId: null,
      exhibitionId: type.exhibition.id,
      price: Number(type.price),
      currency: mirror?.currency ?? "INR",
      taxPercent: Number(type.taxPercent),
      capacity: type.quantity,
      sold,
      held,
      remaining: Math.max(0, type.quantity - sold - held),
      revenue: showMoney.has(type.exhibition.organizerId) ? round2(legacy.revenue + modern.revenue) : null,
      status: saleStatus({
        off: !type.visible || (mirror ? mirror.status !== "ACTIVE" : false),
        closed: exhibitionClosed,
        capacity: type.quantity,
        sold,
        held,
        saleStartsAt: mirror?.saleStartsAt ?? null,
        saleEndsAt: mirror?.saleEndsAt ?? null,
        now,
      }),
      saleStartsAt: mirror?.saleStartsAt ?? null,
      saleEndsAt: mirror?.saleEndsAt ?? null,
      managePath: `/organizer/exhibitions/${type.exhibition.id}/tickets`,
    });
  }
  return rows;
}

/** Tickets sold for one exhibition ticket type: its older bookings plus paid orders on its event mirror, less refunds. */
export async function exhibitionTicketTypeSold(ticketTypeId: string, now = new Date()): Promise<number> {
  const mirror = await prisma.eventTicketType.findUnique({ where: { legacyTicketTypeId: ticketTypeId }, select: { id: true } });
  const [legacy, modern] = await Promise.all([
    legacyTypeSales([ticketTypeId]),
    mirror ? eventTypeSales([mirror.id], now) : Promise.resolve(new Map<string, Sales>()),
  ]);
  return (legacy.get(ticketTypeId)?.sold ?? 0) + (mirror ? (modern.get(mirror.id)?.sold ?? 0) : 0);
}
