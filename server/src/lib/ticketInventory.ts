import { Prisma } from "@prisma/client";

type TicketInventoryClient = Pick<Prisma.TransactionClient, "$queryRaw">;

export interface TicketInventorySource {
  legacyTicketTypeId?: string | null;
  eventTicketTypeId?: string | null;
}

export interface TicketInventoryUsage {
  activeReservationQuantity: number;
  paidOrderQuantity: number;
  /** Seats an open group of friends keeps that nobody of them holds or has bought yet. */
  groupKeptQuantity: number;
  totalConsumedQuantity: number;
}

/**
 * Computes consuming quantity for one Event ticket type.
 *
 * Keep every source in one SQL statement. PostgreSQL READ COMMITTED gives
 * each statement its own MVCC snapshot, even inside an interactive
 * transaction. Separate aggregates could therefore straddle the atomic
 * PAYMENT_PENDING/ACTIVE -> PAID/CONVERTED transition: the reservation
 * aggregate could see the converted state while the order aggregate still
 * sees the pre-payment state, under-counting inventory and permitting an
 * oversell. One statement gives both sums the same snapshot.
 *
 * An unexpired ACTIVE reservation consumes stock until it is converted; a
 * PAID EventTicketOrder consumes stock after conversion. An order may cover several reservations (one per ticket type), so paid
 * stock is the paid order's reservation quantity for this type, never the
 * order's own total quantity.
 * The relation predicate also de-duplicates a defensive ACTIVE+PAID
 * inconsistency rather than counting that purchase twice. Failed/cancelled/
 * refunded orders and expired/cancelled reservations do not consume stock.
 */
export async function getTicketInventoryUsage(
  client: TicketInventoryClient,
  source: TicketInventorySource,
  now: Date = new Date(),
  /** A buyer with the link of this group: its kept seats are there for them. */
  exceptGroupId: string | null = null,
): Promise<TicketInventoryUsage> {
  const eventTicketTypeId = source.eventTicketTypeId ?? null;

  const rows = await client.$queryRaw<Array<{
    activeReservationQuantity: bigint | number;
    paidOrderQuantity: bigint | number;
    groupKeptQuantity: bigint | number;
  }>>`
    SELECT
      COALESCE((
        SELECT SUM(r."quantity")
        FROM "event_ticket_reservations" AS r
        WHERE r."eventTicketTypeId" = ${eventTicketTypeId}
          AND r."status" = 'ACTIVE'
          AND r."expiresAt" > ${now}
          AND NOT EXISTS (
            SELECT 1
            FROM "event_ticket_orders" AS o
            WHERE o."id" = r."orderId"
              AND o."status" = 'PAID'
          )
      ), 0)::bigint AS "activeReservationQuantity",
      COALESCE((
        SELECT SUM(r."quantity")
        FROM "event_ticket_orders" AS o
        INNER JOIN "event_ticket_reservations" AS r
          ON r."orderId" = o."id"
        WHERE r."eventTicketTypeId" = ${eventTicketTypeId}
          AND o."status" = 'PAID'
      ), 0)::bigint
      -- A ticket refunded (or, for a guest, cancelled) on its own leaves its order PAID; its place can be sold again.
      - COALESCE((
        SELECT COUNT(*)
        FROM "event_tickets" AS t
        INNER JOIN "event_ticket_orders" AS o ON o."id" = t."event_ticket_order_id"
        WHERE t."event_ticket_type_id" = ${eventTicketTypeId}
          AND t."status" IN ('REFUNDED', 'CANCELLED')
          AND o."status" = 'PAID'
      ), 0)::bigint AS "paidOrderQuantity",
      COALESCE((
        SELECT COUNT(*)
        FROM "event_seats" AS s
        INNER JOIN "event_seat_groups" AS g ON g."id" = s."groupId"
        WHERE s."eventTicketTypeId" = ${eventTicketTypeId} AND NOT s."blocked"
          AND g."endedAt" IS NULL AND g."expiresAt" > ${now}
          AND g."id" IS DISTINCT FROM ${exceptGroupId}
          AND NOT EXISTS (SELECT 1 FROM "event_tickets" t WHERE t."id" = s."ticketId" AND t."status" IN ('ACTIVE', 'USED'))
          AND NOT EXISTS (SELECT 1 FROM "event_ticket_reservations" r WHERE r."id" = s."heldByReservationId" AND r."status" = 'ACTIVE' AND r."expiresAt" > ${now})
      ), 0)::bigint AS "groupKeptQuantity"
  `;

  const row = rows[0];
  const activeReservationQuantity = Number(row?.activeReservationQuantity ?? 0);
  const paidOrderQuantity = Number(row?.paidOrderQuantity ?? 0);

  const groupKeptQuantity = Number(row?.groupKeptQuantity ?? 0);

  return {
    activeReservationQuantity,
    paidOrderQuantity,
    groupKeptQuantity,
    totalConsumedQuantity: activeReservationQuantity + paidOrderQuantity + groupKeptQuantity,
  };
}
