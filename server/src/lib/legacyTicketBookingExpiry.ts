import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { applyPaymentOutcome } from "./paymentService";

/**
 * A legacy exhibition TicketBooking is created "created" (unpaid) before the
 * visitor opens the payment gateway, and it consumes ticket stock from that
 * moment (see ticketInventory.ts). Legacy checkout has no reservation TTL and
 * no payment retry, so an abandoned checkout used to hold its tickets for
 * ever: one visitor who closed the payment window could sell out an event.
 *
 * This releases such bookings once the hold window has passed. The payment
 * attempt is marked "cancelled" through applyPaymentOutcome, the same path
 * every other cancellation takes, so the booking turns "cancelled" (which no
 * longer consumes stock) and a capture the provider reports later takes the
 * existing compensation-refund branch instead of reviving the booking.
 */
export const DEFAULT_LEGACY_TICKET_HOLD_MINUTES = 30;

export function legacyTicketHoldMinutes(): number {
  const configured = Number(process.env.LEGACY_TICKET_BOOKING_HOLD_MINUTES);
  return Number.isFinite(configured) && configured >= 5 ? configured : DEFAULT_LEGACY_TICKET_HOLD_MINUTES;
}

export interface LegacyTicketBookingExpiryResult {
  expiredCount: number;
  bookingIds: string[];
}

export async function expireStaleLegacyTicketBookings(params: {
  now?: Date;
  holdMinutes?: number;
  batchSize?: number;
  ticketTypeId?: string;
} = {}): Promise<LegacyTicketBookingExpiryResult> {
  const now = params.now ?? new Date();
  const holdMinutes = params.holdMinutes ?? legacyTicketHoldMinutes();
  const cutoff = new Date(now.getTime() - holdMinutes * 60_000);
  const batchSize = Math.min(Math.max(params.batchSize ?? 500, 1), 5000);

  const candidates = await prisma.ticketBooking.findMany({
    where: {
      paymentStatus: { in: ["created", "pending"] },
      createdAt: { lte: cutoff },
      ...(params.ticketTypeId ? { ticketTypeId: params.ticketTypeId } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: batchSize,
    select: { id: true, paymentId: true, exhibitionId: true, ticketTypeId: true, buyerUserId: true, quantity: true },
  });

  const bookingIds: string[] = [];
  for (const booking of candidates) {
    const expired = await prisma.$transaction(async (tx) => {
      if (booking.paymentId) {
        // applyPaymentOutcome locks the payment row first, so a capture that
        // lands at the same moment either wins (booking paid, untouched here)
        // or arrives after this and is refunded as a late capture.
        const result = await applyPaymentOutcome(booking.paymentId, "cancelled", {}, tx);
        if (!result.applied) return false;
        return true;
      }
      const updated = await tx.ticketBooking.updateMany({
        where: { id: booking.id, paymentStatus: { in: ["created", "pending"] } },
        data: { paymentStatus: "cancelled" },
      });
      return updated.count === 1;
    });
    if (!expired) continue;

    bookingIds.push(booking.id);
    await logAudit({
      actorUserId: null,
      action: "ticketBooking.holdExpired",
      entityType: "TicketBooking",
      entityId: booking.id,
      metadata: {
        exhibitionId: booking.exhibitionId,
        ticketTypeId: booking.ticketTypeId,
        buyerUserId: booking.buyerUserId,
        quantity: booking.quantity,
        holdMinutes,
      },
    });
  }

  return { expiredCount: bookingIds.length, bookingIds };
}
