import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * Visitors for the platform admin: anyone who bought a ticket, through the Event checkout (how visitors buy now) or
 * an older exhibition booking. Counts and spend cover both; spend is what they paid less refunds.
 */

/** Someone the Visitors pages know about: they hold an older booking or an Event checkout order. */
export const VISITOR_WHERE = (userId: string): Prisma.UserWhereInput => ({
  id: userId,
  OR: [{ ticketBookings: { some: {} } }, { eventTicketOrders: { some: {} } }],
});

export interface VisitorTotals {
  tickets: number;
  events: number;
  checkIns: number;
  spent: number;
  lastPurchase: Date | null;
}

type TotalsRow = {
  user_id: string;
  tickets: bigint | number;
  events: bigint | number;
  check_ins: bigint | number;
  spent: Prisma.Decimal | number | string;
  last_purchase: Date | null;
};

/** Per visitor: tickets held, events, check-ins, spend (net of refunds) and last purchase, across both checkouts. */
export async function visitorTotals(userIds: string[]): Promise<Map<string, VisitorTotals>> {
  if (userIds.length === 0) return new Map();
  const ids = Prisma.join(userIds);
  const rows = await prisma.$queryRaw<TotalsRow[]>(Prisma.sql`
    WITH requested AS (SELECT unnest(ARRAY[${ids}]::text[]) AS user_id),
    purchases AS (
      SELECT b."buyerUserId" AS user_id, b.quantity AS tickets, COALESCE(x."eventId", x.id) AS event_key, b."createdAt" AS at
      FROM ticket_bookings b JOIN requested r ON r.user_id = b."buyerUserId" JOIN exhibitions x ON x.id = b."exhibitionId"
      UNION ALL
      SELECT o."userId", o.quantity, o."eventId", o."createdAt"
      FROM event_ticket_orders o JOIN requested r ON r.user_id = o."userId"
    ),
    check_ins AS (
      SELECT b."buyerUserId" AS user_id, COUNT(ci.id) AS n
      FROM check_ins ci JOIN ticket_bookings b ON b.id = ci."ticketBookingId" JOIN requested r ON r.user_id = b."buyerUserId"
      GROUP BY b."buyerUserId"
      UNION ALL
      SELECT t.user_id, COUNT(ci.id)
      FROM event_ticket_check_ins ci JOIN event_tickets t ON t.id = ci.event_ticket_id JOIN requested r ON r.user_id = t.user_id
      GROUP BY t.user_id
    ),
    spend AS (
      SELECT b."buyerUserId" AS user_id, SUM(p.amount - p."refundedAmount") AS spent
      FROM ticket_bookings b JOIN requested r ON r.user_id = b."buyerUserId" JOIN payments p ON p.id = b."paymentId"
      WHERE p.status IN ('paid', 'partially_refunded', 'refunded')
      GROUP BY b."buyerUserId"
      UNION ALL
      SELECT o."userId", SUM(o."totalAmount" - p."refundedAmount")
      FROM event_ticket_orders o JOIN requested r ON r.user_id = o."userId" JOIN payments p ON p.id = o."paymentId"
      WHERE o.status IN ('PAID', 'REFUNDED') AND p.status IN ('paid', 'partially_refunded', 'refunded')
      GROUP BY o."userId"
    )
    SELECT r.user_id,
           COALESCE((SELECT SUM(tickets) FROM purchases p WHERE p.user_id = r.user_id), 0)::bigint AS tickets,
           (SELECT COUNT(DISTINCT event_key) FROM purchases p WHERE p.user_id = r.user_id)::bigint AS events,
           COALESCE((SELECT SUM(n) FROM check_ins c WHERE c.user_id = r.user_id), 0)::bigint AS check_ins,
           COALESCE((SELECT SUM(spent) FROM spend s WHERE s.user_id = r.user_id), 0)::numeric AS spent,
           (SELECT MAX(at) FROM purchases p WHERE p.user_id = r.user_id) AS last_purchase
    FROM requested r
  `);
  return new Map(
    rows.map((row) => [
      row.user_id,
      {
        tickets: Number(row.tickets),
        events: Number(row.events),
        checkIns: Number(row.check_ins),
        spent: Math.round(Number(row.spent) * 100) / 100,
        lastPurchase: row.last_purchase,
      },
    ])
  );
}

export interface VisitorPurchaseRow {
  id: string;
  source: "booking" | "order";
  eventName: string;
  /** The platform page for it, when it belongs to an exhibition. */
  exhibitionId: string | null;
  ticketTypes: string;
  quantity: number;
  amount: number;
  status: string;
  purchasedAt: Date;
  checkedIn: number;
}

/** Every purchase, newest first: older bookings and Event checkout orders. */
export async function visitorPurchases(userId: string): Promise<VisitorPurchaseRow[]> {
  const [bookings, orders] = await Promise.all([
    prisma.ticketBooking.findMany({
      where: { buyerUserId: userId },
      include: { exhibition: { select: { id: true, name: true } }, ticketType: { select: { name: true } }, _count: { select: { checkIns: true } } },
    }),
    prisma.eventTicketOrder.findMany({
      where: { userId },
      include: {
        event: { select: { title: true, exhibition: { select: { id: true, name: true } } } },
        reservations: { select: { eventTicketType: { select: { name: true } } } },
        tickets: { select: { status: true } },
      },
    }),
  ]);
  const rows: VisitorPurchaseRow[] = [
    ...bookings.map((b) => ({
      id: b.id,
      source: "booking" as const,
      eventName: b.exhibition.name,
      exhibitionId: b.exhibition.id,
      ticketTypes: b.ticketType?.name ?? "Ticket",
      quantity: b.quantity,
      amount: Number(b.amountPaid),
      status: b.paymentStatus,
      purchasedAt: b.createdAt,
      checkedIn: b._count.checkIns,
    })),
    ...orders.map((o) => ({
      id: o.id,
      source: "order" as const,
      eventName: o.event.exhibition?.name ?? o.event.title,
      exhibitionId: o.event.exhibition?.id ?? null,
      ticketTypes: [...new Set(o.reservations.map((r) => r.eventTicketType.name))].join(", ") || "Ticket",
      quantity: o.quantity,
      amount: Number(o.totalAmount),
      status: o.status.toLowerCase(),
      purchasedAt: o.createdAt,
      checkedIn: o.tickets.filter((t) => t.status === "USED").length,
    })),
  ];
  return rows.sort((a, b) => b.purchasedAt.getTime() - a.purchasedAt.getTime());
}

export interface VisitorPaymentRow {
  id: string;
  eventName: string;
  amount: number;
  refundedAmount: number;
  status: string;
  createdAt: Date;
}

/** Payments behind those purchases, newest first. */
export async function visitorPayments(userId: string): Promise<VisitorPaymentRow[]> {
  const payments = await prisma.payment.findMany({
    where: { OR: [{ ticketBooking: { buyerUserId: userId } }, { eventTicketOrder: { userId } }] },
    include: {
      ticketBooking: { select: { exhibition: { select: { name: true } } } },
      eventTicketOrder: { select: { event: { select: { title: true, exhibition: { select: { name: true } } } } } },
    },
    orderBy: { createdAt: "desc" },
  });
  return payments.map((p) => ({
    id: p.id,
    eventName: p.ticketBooking?.exhibition.name ?? p.eventTicketOrder?.event.exhibition?.name ?? p.eventTicketOrder?.event.title ?? "—",
    amount: Number(p.amount),
    refundedAmount: Number(p.refundedAmount),
    status: p.status,
    createdAt: p.createdAt,
  }));
}

export interface VisitorCheckInRow {
  id: string;
  eventName: string;
  method: string;
  scannedAt: Date;
}

/** Gate check-ins from both checkouts, newest first. */
export async function visitorCheckIns(userId: string): Promise<VisitorCheckInRow[]> {
  const [older, tickets] = await Promise.all([
    prisma.checkIn.findMany({
      where: { ticketBooking: { buyerUserId: userId } },
      include: { ticketBooking: { select: { exhibition: { select: { name: true } } } } },
    }),
    prisma.eventTicketCheckIn.findMany({
      where: { eventTicket: { userId } },
      include: { event: { select: { title: true, exhibition: { select: { name: true } } } } },
    }),
  ]);
  const rows: VisitorCheckInRow[] = [
    ...older.map((c) => ({ id: c.id, eventName: c.ticketBooking.exhibition.name, method: String(c.method).toLowerCase(), scannedAt: c.scannedAt })),
    ...tickets.map((c) => ({ id: c.id, eventName: c.event.exhibition?.name ?? c.event.title, method: String(c.method).toLowerCase(), scannedAt: c.scannedAt })),
  ];
  return rows.sort((a, b) => b.scannedAt.getTime() - a.scannedAt.getTime());
}
