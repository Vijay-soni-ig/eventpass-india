import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { eventIsOver } from "./boothDesign";
import { applyPaymentOutcome } from "./paymentService";
import { getProviderForPayment } from "./paymentAccounts";
import { recordReservationExpiryAudit } from "./stallReservationExpiry";
import { processStallWaitlist } from "./stallWaitlist";

/**
 * Giving a stall back: when a payment was started and never finished, and when an exhibitor who has not paid wants
 * another stall or none. Also what ends a participation's other claims on stalls.
 */

/** A checkout nobody finished keeps its stall this long. Money that still arrives later is refunded (paymentService.ts). */
export const PAYMENT_ABANDONED_MS = 60 * 60 * 1000;

/** Not settled. "failed" counts too: the order could not be opened and the booking was never put back. */
export const UNSETTLED_PAYMENT = ["created", "pending", "failed"] as const;
const UNSETTLED = new Set<string>(UNSETTLED_PAYMENT);
const PAYMENT_SELECT = { id: true, status: true, providerOrderId: true, paymentAccountId: true } as const;

export type OrderLookup = (payment: { id: string; providerOrderId: string | null; paymentAccountId: string | null }) => Promise<Array<{ status: string }>>;

export const askProvider: OrderLookup = async (payment) => {
  if (!payment.providerOrderId) return [];
  return (await getProviderForPayment(payment)).fetchOrderPayments(payment.providerOrderId);
};

/** True only when the gateway says it holds no money for this payment. No answer counts as "may hold money". */
export async function gatewayHoldsNothing(payment: Parameters<OrderLookup>[0], lookUp: OrderLookup): Promise<boolean> {
  try {
    return !(await lookUp(payment)).some((attempt) => attempt.status === "captured" || attempt.status === "authorized");
  } catch (error) {
    console.error(JSON.stringify({ event: "stall_payment_lookup_failed", paymentId: payment.id, errorName: error instanceof Error ? error.name : "unknown" }));
    return false;
  }
}

/**
 * Closes the checkout of a payment-pending participation so that its stall can be changed or given back.
 * "money_may_be_in" means the exhibitor may just have paid: nothing is touched.
 */
export async function closeOpenStallPayment(participationId: string, lookUp: OrderLookup = askProvider): Promise<"closed" | "money_may_be_in"> {
  // Only the latest attempt can be open: starting another retires the one before it. (Parts of a plan come after "confirmed".)
  const latest = await prisma.stallBooking.findFirst({ where: { exhibitionExhibitorId: participationId }, orderBy: { createdAt: "desc" }, select: { payment: { select: PAYMENT_SELECT } } });
  const payment = latest?.payment;
  if (!payment || !UNSETTLED.has(payment.status)) return "closed";
  if (!(await gatewayHoldsNothing(payment, lookUp))) return "money_may_be_in";
  await applyPaymentOutcome(payment.id, "cancelled");
  return "closed";
}

/**
 * Releases the stalls of checkouts that were started over an hour ago and never finished. Without this a closed
 * browser tab would keep a stall from everyone for good: a payment-pending reservation is left alone by the hourly
 * expiry on purpose. Runs in the background because it asks the gateway first.
 */
export async function releaseAbandonedStallPayments(options: { exhibitionId?: string; now?: number; batchSize?: number; lookUp?: OrderLookup } = {}): Promise<number> {
  const { exhibitionId, now = Date.now(), batchSize = 100, lookUp = askProvider } = options;
  const started = { createdAt: { gt: new Date(now - PAYMENT_ABANDONED_MS) } };
  const abandoned = await prisma.exhibitionExhibitor.findMany({
    where: { status: "payment_pending", ...(exhibitionId ? { exhibitionId } : {}), stallBookings: { some: {}, none: { payment: { is: started } } } },
    orderBy: { updatedAt: "asc" },
    take: batchSize,
    select: { id: true, exhibitionId: true, stallBookings: { orderBy: { createdAt: "desc" }, take: 1, select: { stallId: true, payment: { select: PAYMENT_SELECT } } } },
  });
  const freed = new Set<string>();
  let released = 0;
  for (const { id: participationId, exhibitionId: inExhibition, stallBookings: [booking] } of abandoned) {
    const payment = booking?.payment;
    if (!payment || !UNSETTLED.has(payment.status) || !(await gatewayHoldsNothing(payment, lookUp))) continue;
    const done = await prisma.$transaction(async (tx) => {
      const closed = await applyPaymentOutcome(payment.id, "cancelled", {}, tx);
      // Paid, failed or retired by the exhibitor's own retry in the meantime.
      if (!closed.applied) return false;
      const back = await tx.stall.updateMany({
        where: { id: booking.stallId, status: "reserved", exhibitionExhibitorId: participationId },
        data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
      });
      if (back.count === 0) return false;
      await tx.exhibitionExhibitor.updateMany({ where: { id: participationId, status: "stall_reserved" }, data: { status: "approved" } });
      return true;
    });
    if (!done) continue;
    released += 1;
    freed.add(inExhibition);
    await recordReservationExpiryAudit(inExhibition, booking.stallId, participationId, payment.id);
  }
  for (const freedIn of freed) await offerFreedStalls(freedIn);
  return released;
}

/** Offers stalls that just became free to whoever is waiting. The release itself already stands, so this never fails it. */
export async function offerFreedStalls(exhibitionId: string): Promise<void> {
  await processStallWaitlist(exhibitionId).catch((error) => console.error("Stall waitlist processing failed", error));
}

/** A participation that is over keeps no stall held for it and no place in a queue. */
export async function endStallClaims(tx: Prisma.TransactionClient, participationId: string): Promise<void> {
  await tx.stall.updateMany({ where: { heldForId: participationId, status: "available" }, data: { heldForId: null, heldUntil: null, holdNote: null } });
  await tx.stallWaitlistEntry.updateMany({ where: { participationId, status: { in: ["waiting", "offered"] } }, data: { status: "cancelled" } });
}

/** Why stalls of this exhibition can't be booked any more, or null. An event that is only hidden or paused still can. */
export function stallBookingClosed(exhibition: { status: string; endDate: Date | null; event: { status: string; endDate: Date | null } | null }): string | null {
  const cancelled = exhibition.event ? exhibition.event.status === "CANCELLED" : exhibition.status === "cancelled";
  if (cancelled) return "This event was cancelled, so its stalls can no longer be booked.";
  const completed = exhibition.event ? exhibition.event.status === "COMPLETED" : exhibition.status === "completed";
  if (completed || eventIsOver(exhibition)) return "This event is over, so its stalls can no longer be booked.";
  return null;
}

export const stallBookingClosedSelect = { status: true, endDate: true, event: { select: { status: true, endDate: true } } } as const;

/** Audit entry for a stall an exhibitor gave back. */
export async function auditStallReleased(actorUserId: string, stallId: string, metadata: Prisma.InputJsonObject): Promise<void> {
  await logAudit({ actorUserId, action: "stall.released", entityType: "Stall", entityId: stallId, metadata });
}
