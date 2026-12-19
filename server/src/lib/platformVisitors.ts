import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * Visitors for the platform admin: anyone who bought a ticket through the Event checkout. Spend is what they paid
 * less refunds.
 */

/** Someone the Visitors pages know about: they hold an Event checkout order. */
export const VISITOR_WHERE = (userId: string): Prisma.UserWhereInput => ({
  id: userId,
  eventTicketOrders: { some: {} },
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

/** Per visitor: tickets held, events, check-ins, spend (net of refunds) and last purchase. */
export async function visitorTotals(userIds: string[]): Promise<Map<string, VisitorTotals>> {
  if (userIds.length === 0) return new Map();
  const ids = Prisma.join(userIds);
  const rows = await prisma.$queryRaw<TotalsRow[]>(Prisma.sql`
    WITH requested AS (SELECT unnest(ARRAY[${ids}]::text[]) AS user_id),
    purchases AS (
      SELECT o."userId" AS user_id, o.quantity AS tickets, o."eventId" AS event_key, o."createdAt" AS at
      FROM event_ticket_orders o JOIN requested r ON r.user_id = o."userId"
    ),
    check_ins AS (
      SELECT t.user_id, COUNT(ci.id) AS n
      FROM event_ticket_check_ins ci JOIN event_tickets t ON t.id = ci.event_ticket_id JOIN requested r ON r.user_id = t.user_id
      GROUP BY t.user_id
    ),
    spend AS (
      SELECT o."userId" AS user_id, SUM(o."totalAmount" - p."refundedAmount") AS spent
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
  source: "order";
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

/** Every Event checkout order, newest first. */
export async function visitorPurchases(userId: string): Promise<VisitorPurchaseRow[]> {
  const orders = await prisma.eventTicketOrder.findMany({
    where: { userId },
    include: {
      event: { select: { title: true, exhibition: { select: { id: true, name: true } } } },
      reservations: { select: { eventTicketType: { select: { name: true } } } },
      tickets: { select: { status: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return orders.map((o) => ({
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
  }));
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
    where: { eventTicketOrder: { userId } },
    include: {
      eventTicketOrder: { select: { event: { select: { title: true, exhibition: { select: { name: true } } } } } },
    },
    orderBy: { createdAt: "desc" },
  });
  return payments.map((p) => ({
    id: p.id,
    eventName: p.eventTicketOrder?.event.exhibition?.name ?? p.eventTicketOrder?.event.title ?? "—",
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

/** Gate check-ins, newest first. */
export async function visitorCheckIns(userId: string): Promise<VisitorCheckInRow[]> {
  const scans = await prisma.eventTicketCheckIn.findMany({
    where: { eventTicket: { userId } },
    include: { event: { select: { title: true, exhibition: { select: { name: true } } } } },
    orderBy: { scannedAt: "desc" },
  });
  return scans.map((c) => ({ id: c.id, eventName: c.event.exhibition?.name ?? c.event.title, method: String(c.method).toLowerCase(), scannedAt: c.scannedAt }));
}
