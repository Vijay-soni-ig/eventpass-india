import { DIRECT_PAYMENT_PROVIDER, isOrganizerHeldMoney } from "./directPaymentConstants";
import { sendOpsAlert } from "./opsAlert";
import { Prisma, type Payment, type Refund, type RefundReason } from "@prisma/client";
import { prisma } from "./prisma";
import { getProviderForPayment } from "./paymentAccounts";
import { logAudit } from "./audit";
import { applyPlanPurchaseRefund } from "./planPurchaseSettlement";
import { applyAddOnRefund } from "./addOnSettlement";
import { applyBannerRefund } from "./bannerSettlement";
import { applyFeaturedRefund } from "./featuredSettlement";
import { takeBackKeptSeats } from "./keptBackSeats";
import { LIVE_STALL_BOOKING, endStallSchedules } from "./stallPaymentPlans";
import { postRefundDebit, postRefundFee } from "./organizerLedger";

type RefundAuthorization = (tx: Prisma.TransactionClient) => Promise<void>;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export class RefundError extends Error {
  constructor(
    public readonly code:
      | "PAYMENT_NOT_REFUNDABLE"
      | "FREE_PAYMENT"
      | "INVALID_AMOUNT"
      | "EXCEEDS_REMAINING"
      | "REFUND_NOT_FOUND"
      | "REFUND_NOT_PENDING"
      | "PROVIDER_NOT_MOCK",
    message: string
  ) {
    super(message);
    this.name = "RefundError";
  }
}

/** Live-computed from the database — never trusts a client-supplied figure. */
export async function getRefundTotals(paymentId: string, client: Prisma.TransactionClient = prisma) {
  const payment = await client.payment.findUniqueOrThrow({ where: { id: paymentId } });
  const pending = await client.refund.aggregate({
    where: { paymentId, status: { in: ["REQUESTED", "PROCESSING"] } },
    _sum: { amount: true },
  });
  const originalAmount = Number(payment.amount);
  const refundedAmount = Number(payment.refundedAmount);
  const pendingAmount = Number(pending._sum.amount ?? 0);
  const refundableAmount = round2(originalAmount - refundedAmount - pendingAmount);
  return { originalAmount, refundedAmount, pendingAmount, refundableAmount };
}

/**
 * Razorpay's Node SDK rejects HTTP API errors with a structured
 * { statusCode, error } object. A definitive 4xx means the refund request
 * was rejected; unlike a timeout or 5xx, it must not reserve refundable
 * balance indefinitely. 408/409/499 remain ambiguous and are reconciled
 * through the signed webhook/local refund reference.
 */
function getDefinitiveProviderRejectionStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const providerError = error as { statusCode?: unknown; error?: unknown };
  const statusCode = Number(providerError.statusCode);
  if (
    !providerError.error ||
    typeof providerError.error !== "object" ||
    !Number.isInteger(statusCode) ||
    statusCode < 400 ||
    statusCode >= 500 ||
    statusCode === 408 ||
    statusCode === 409 ||
    statusCode === 499
  ) {
    return null;
  }
  return statusCode;
}

/**
 * Requests a refund against a payment: validates eligibility, atomically
 * reserves the requested amount (so a concurrent request can't also spend
 * it), then asks the provider to actually move money. Idempotent per
 * (paymentId, idempotencyKey) — a repeated call with the same key returns
 * the existing refund instead of contacting the provider again.
 *
 * Full pipeline (mirrors the payment-capture pipeline in paymentService.ts):
 *   validate -> lock payment row -> compute live refundable amount ->
 *   create Refund(PROCESSING) -> call provider -> provider confirms (or not)
 *   -> finalize (SUCCEEDED/FAILED) -> update Payment totals/status.
 */
export async function requestRefund(params: {
  paymentId: string;
  amount?: number;
  reason: RefundReason;
  reasonNote?: string;
  idempotencyKey: string;
  /** Null only for system-initiated refunds whose requesting user no longer exists. */
  requestedByUserId: string | null;
  /**
   * Refund one ticket of an event ticket order instead of the whole payment.
   * The amount is that ticket's share of what was paid, worked out here.
   */
  eventTicketId?: string;
}, authorize?: RefundAuthorization): Promise<{ refund: Refund; payment: Payment }> {
  // Phase 1: authorize and reserve the amount atomically. The optional
  // authorization callback runs before the payment lock so callers can take
  // the owning organizer lock first; provider I/O remains outside this tx.
  const reservation = await prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    const locked = await tx.$queryRaw<Payment[]>`SELECT * FROM "payments" WHERE "id" = ${params.paymentId} FOR UPDATE`;
    const payment = locked[0];
    if (!payment) throw new RefundError("PAYMENT_NOT_REFUNDABLE", "Payment not found");

    // Check idempotency only after acquiring the payment row lock, before
    // computing refundable balance (which may already be zero after the
    // winning request reserved or completed the full refund).
    const existingUnderLock = await tx.refund.findUnique({
      where: { paymentId_idempotencyKey: { paymentId: params.paymentId, idempotencyKey: params.idempotencyKey } },
    });
    if (existingUnderLock) {
      const paymentModel = await tx.payment.findUniqueOrThrow({ where: { id: params.paymentId } });
      return { refund: existingUnderLock, payment: paymentModel, alreadyExisted: true as const };
    }

    // Money paid straight to the organizer is returned by the organizer, outside any gateway.
    const direct = isOrganizerHeldMoney(payment.provider);
    const provider = direct ? null : await getProviderForPayment(payment);
    if (payment.status !== "paid" && payment.status !== "partially_refunded") {
      throw new RefundError("PAYMENT_NOT_REFUNDABLE", `Only a paid payment can be refunded (current status: ${payment.status})`);
    }
    if (payment.provider === "free") {
      throw new RefundError("FREE_PAYMENT", "A free payment never moved real money and cannot be refunded through a gateway");
    }

    const pendingRefunds = await tx.refund.findMany({
      where: { paymentId: params.paymentId, status: { in: ["REQUESTED", "PROCESSING"] } },
      select: { amount: true, eventTicketId: true },
    });
    const originalAmount = Number(payment.amount);
    const refundedAmount = Number(payment.refundedAmount);

    // Universal Event tickets are indivisible admission rights: money goes back
    // whole tickets at a time, never a slice of one, so no issued ticket stays
    // active after its money was returned. A used ticket is never refunded here.
    const eventTicketOrder = await tx.eventTicketOrder.findUnique({
      where: { paymentId: payment.id },
      include: {
        tickets: { select: { id: true, status: true, eventTicketTypeId: true } },
        reservations: { select: { eventTicketTypeId: true, unitPrice: true } },
      },
    });
    if (params.eventTicketId && !eventTicketOrder) {
      throw new RefundError("PAYMENT_NOT_REFUNDABLE", "Only an event ticket order can be refunded one ticket at a time");
    }
    const pendingAmount = round2(pendingRefunds.reduce((sum, row) => sum + Number(row.amount), 0));
    const refundableAmount = round2(originalAmount - refundedAmount - pendingAmount);

    let ticketShare: number | null = null;
    if (eventTicketOrder && params.eventTicketId) {
      const ticket = eventTicketOrder.tickets.find((t) => t.id === params.eventTicketId);
      if (!ticket) throw new RefundError("PAYMENT_NOT_REFUNDABLE", "That ticket is not part of this payment");
      if (ticket.status === "USED") throw new RefundError("PAYMENT_NOT_REFUNDABLE", "A checked-in ticket cannot be refunded");
      if (ticket.status !== "ACTIVE") throw new RefundError("PAYMENT_NOT_REFUNDABLE", "This ticket has already been refunded or cancelled");
      if (pendingRefunds.some((row) => row.eventTicketId === null || row.eventTicketId === ticket.id)) {
        throw new RefundError("EXCEEDS_REMAINING", "A refund covering this ticket is already in progress");
      }
      const othersStillHeld = eventTicketOrder.tickets.some((t) => t.id !== ticket.id && (t.status === "ACTIVE" || t.status === "USED"));
      if (!othersStillHeld) {
        // The last ticket standing takes whatever is left, so shares never leave a few paise behind.
        ticketShare = refundableAmount;
      } else {
        const unitPrice = Number(eventTicketOrder.reservations.find((r) => r.eventTicketTypeId === ticket.eventTicketTypeId)?.unitPrice ?? 0);
        const subtotal = Number(eventTicketOrder.subtotal);
        // What was paid (after discounts, with fees) shared by list price.
        ticketShare = subtotal > 0 ? round2(originalAmount * (unitPrice / subtotal)) : 0;
        ticketShare = Math.min(ticketShare, refundableAmount);
      }
      if (params.amount !== undefined && Math.abs(round2(params.amount) - ticketShare) > 0.005) {
        throw new RefundError("INVALID_AMOUNT", `A single ticket is refunded at its share of the order (${ticketShare})`);
      }
    } else if (eventTicketOrder) {
      if (eventTicketOrder.tickets.some((ticket) => ticket.status === "USED")) {
        throw new RefundError("PAYMENT_NOT_REFUNDABLE", "A checked-in event ticket cannot be refunded through the standard refund flow");
      }
    }

    const resolvedAmount = ticketShare ?? (params.amount === undefined ? refundableAmount : round2(params.amount));
    if (!(resolvedAmount > 0)) {
      if (params.amount === undefined && refundableAmount <= 0) {
        // Nothing is left to refund: say so instead of blaming the amount, which the caller did not send.
        throw new RefundError("EXCEEDS_REMAINING", "This payment has already been refunded in full, or a refund for the remaining amount is already in progress");
      }
      throw new RefundError("INVALID_AMOUNT", "Refund amount must be greater than zero");
    }
    // The whole order returns everything that is left (all of it, unless some tickets were refunded one by one).
    if (eventTicketOrder && ticketShare === null && Math.abs(resolvedAmount - refundableAmount) > 0.005) {
      throw new RefundError("INVALID_AMOUNT", "Universal event tickets require a full refund");
    }
    // A plan purchase is refunded in full or not at all: a partial refund
    // would leave the plan active after some of its money went back.
    const planPurchase = await tx.planPurchase.findUnique({ where: { paymentId: payment.id }, select: { id: true } });
    if (planPurchase && (refundedAmount > 0 || Math.abs(resolvedAmount - originalAmount) > 0.005)) {
      throw new RefundError("INVALID_AMOUNT", "A plan purchase can only be refunded in full");
    }
    // An add-on is refunded in full or not at all: a partial refund would leave it counting after some money went back.
    const addOn = await tx.addOnPurchase.findUnique({ where: { paymentId: payment.id }, select: { id: true } });
    if (addOn && (refundedAmount > 0 || Math.abs(resolvedAmount - originalAmount) > 0.005)) {
      throw new RefundError("INVALID_AMOUNT", "An add-on can only be refunded in full");
    }
    // A banner is refunded in full or not at all: a partial refund would leave it showing after some money went back.
    const banner = await tx.homepageBanner.findUnique({ where: { paymentId: payment.id }, select: { id: true } });
    if (banner && (refundedAmount > 0 || Math.abs(resolvedAmount - originalAmount) > 0.005)) {
      throw new RefundError("INVALID_AMOUNT", "A banner can only be refunded in full");
    }
    const featured = await tx.featuredListing.findUnique({ where: { paymentId: payment.id }, select: { id: true } });
    if (featured && (refundedAmount > 0 || Math.abs(resolvedAmount - originalAmount) > 0.005)) {
      throw new RefundError("INVALID_AMOUNT", "A Featured listing can only be refunded in full");
    }
    if (resolvedAmount > refundableAmount + 0.005) {
      throw new RefundError(
        "EXCEEDS_REMAINING",
        `Refund amount ${resolvedAmount} exceeds the remaining refundable amount ${refundableAmount}`
      );
    }

    let refund: Refund;
    try {
      refund = await tx.refund.create({
        data: {
          paymentId: params.paymentId,
          amount: resolvedAmount,
          status: "PROCESSING",
          reason: params.reason,
          reasonNote: params.reasonNote,
          idempotencyKey: params.idempotencyKey,
          provider: provider?.name ?? payment.provider ?? DIRECT_PAYMENT_PROVIDER,
          requestedByUserId: params.requestedByUserId,
          eventTicketId: ticketShare !== null ? params.eventTicketId : null,
        },
      });
    } catch (err) {
      // A concurrent request with the identical idempotency key won the
      // race to create the row first — treat it as the same idempotent
      // replay case as the under-lock lookup above.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const winner = await tx.refund.findUniqueOrThrow({
          where: { paymentId_idempotencyKey: { paymentId: params.paymentId, idempotencyKey: params.idempotencyKey } },
        });
        const paymentModel = await tx.payment.findUniqueOrThrow({ where: { id: params.paymentId } });
        return { refund: winner, payment: paymentModel, alreadyExisted: true as const };
      }
      throw err;
    }

    // Re-fetch through the normal (non-raw) query API so the returned
    // Payment is a properly typed model object, not a raw-row shape.
    const paymentModel = await tx.payment.findUniqueOrThrow({ where: { id: params.paymentId } });
    return { refund, payment: paymentModel, alreadyExisted: false as const, provider };
  });

  if (reservation.alreadyExisted) {
    // The first try stopped between writing the refund down and finishing it. No gateway will ever finish this one.
    if (reservation.refund.status === "PROCESSING" && isOrganizerHeldMoney(reservation.payment.provider)) {
      return finalizeRefundSuccess(reservation.refund.id, `manual_${reservation.refund.id}`);
    }
    return { refund: reservation.refund, payment: reservation.payment };
  }
  const provider = reservation.provider;

  await logAudit({
    actorUserId: params.requestedByUserId,
    action: "refund.requested",
    entityType: "Payment",
    entityId: params.paymentId,
    metadata: { refundId: reservation.refund.id, amount: Number(reservation.refund.amount), reason: params.reason },
  });

  // A direct payment has no gateway to call: the organizer who asked for this
  // refund returns the money themselves, so it is recorded as done at once.
  if (!provider) {
    return finalizeRefundSuccess(reservation.refund.id, `manual_${reservation.refund.id}`);
  }

  // Phase 2: call the provider — never inside the row-lock transaction
  // (a network call must not hold a DB lock).
  const paymentRow = await prisma.payment.findUniqueOrThrow({ where: { id: params.paymentId } });
  if (!paymentRow.providerPaymentId) {
    return finalizeRefundFailure(reservation.refund.id, "This payment has no provider payment id to refund against");
  }

  try {
    const result = await provider.refund(paymentRow.providerPaymentId, Number(reservation.refund.amount), {
      exhibitTixRefundId: reservation.refund.id,
    });
    if (result.status === "processed") {
      const outcome = await finalizeRefundSuccess(reservation.refund.id, result.providerRefundId);
      return outcome;
    }
    if (result.status === "failed") {
      return finalizeRefundFailure(reservation.refund.id, "Payment provider reported the refund as failed", undefined, result.providerRefundId);
    }
    // "pending" — the provider accepted the request but hasn't confirmed
    // yet. The Refund stays PROCESSING; a later confirmation (mock-complete
    // in dev/test, or a real webhook for a live gateway — see Known Issues
    // in the Phase 19B report) finalizes it. Payment is untouched until then.
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: params.paymentId } });
    const refund = await prisma.refund.update({
      where: { id: reservation.refund.id },
      data: { providerRefundId: result.providerRefundId },
    });
    return { refund, payment };
  } catch (error) {
    const rejectionStatus = getDefinitiveProviderRejectionStatus(error);
    if (rejectionStatus !== null) {
      // Keep the stored reason generic, but log the provider's own short reason
      // (never credentials) so operators can see why a refund was rejected.
      const detail = (error as { error?: { code?: unknown; description?: unknown } }).error;
      console.error(JSON.stringify({
        event: "refund_provider_rejected",
        refundId: reservation.refund.id,
        paymentId: params.paymentId,
        statusCode: rejectionStatus,
        providerCode: typeof detail?.code === "string" ? detail.code : null,
        providerDescription: typeof detail?.description === "string" ? detail.description.slice(0, 200) : null,
      }));
      return finalizeRefundFailure(
        reservation.refund.id,
        `Payment provider rejected the refund request (HTTP ${rejectionStatus})`,
      );
    }

    // A timeout, 5xx, or unknown transport/finalization error does not prove
    // the provider rejected the refund. It may already have created the
    // remote refund; keep the reservation PROCESSING so its signed webhook
    // can reconcile it through the local Refund.id carried in provider notes.
    const [refund, payment] = await Promise.all([
      prisma.refund.findUniqueOrThrow({ where: { id: reservation.refund.id } }),
      prisma.payment.findUniqueOrThrow({ where: { id: params.paymentId } }),
    ]);
    return { refund, payment };
  }
}

/**
 * Marks a PROCESSING refund SUCCEEDED and updates the payment's confirmed
 * totals/status. This is the only place `Payment.refundedAmount` moves —
 * it never advances for a merely-requested or still-processing refund.
 */
export async function finalizeRefundSuccess(
  refundId: string,
  providerRefundId?: string,
  authorize?: RefundAuthorization
): Promise<{ refund: Refund; payment: Payment }> {
  const result = await prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    const refund = await tx.refund.findUnique({ where: { id: refundId } });
    if (!refund) throw new RefundError("REFUND_NOT_FOUND", "Refund not found");
    if (refund.status !== "PROCESSING" && refund.status !== "REQUESTED") {
      // Already terminal — idempotent no-op, return current state rather
      // than re-applying (e.g. a duplicate webhook/mock-complete call).
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: refund.paymentId } });
      return { refund, payment, applied: false as const };
    }

    const lockedPaymentRows = await tx.$queryRaw<Payment[]>`SELECT * FROM "payments" WHERE "id" = ${refund.paymentId} FOR UPDATE`;
    const payment = lockedPaymentRows[0];

    // Another finalizer may have completed this refund while we waited for the
    // payment row lock. Re-read the refund after acquiring that lock so the
    // terminal-state check is serialized with payment mutation. Otherwise two
    // concurrent success callbacks can both add the same refund amount.
    const currentRefund = await tx.refund.findUnique({ where: { id: refundId } });
    if (!currentRefund) throw new RefundError("REFUND_NOT_FOUND", "Refund not found");
    if (currentRefund.status !== "PROCESSING" && currentRefund.status !== "REQUESTED") {
      const currentPayment = await tx.payment.findUniqueOrThrow({ where: { id: currentRefund.paymentId } });
      return { refund: currentRefund, payment: currentPayment, applied: false as const };
    }

    const newRefundedAmount = round2(Number(payment.refundedAmount) + Number(currentRefund.amount));
    const originalAmount = Number(payment.amount);
    const newStatus = newRefundedAmount >= originalAmount - 0.005 ? "refunded" : "partially_refunded";

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: { refundedAmount: newRefundedAmount, status: newStatus },
    });

    const settledOrder = await tx.eventTicketOrder.findUnique({ where: { paymentId: payment.id }, select: { id: true } });
    if (settledOrder && currentRefund.eventTicketId) {
      // One ticket went back: only that ticket stops working. The order itself
      // is refunded once none of its tickets is left (the payment says so too).
      await tx.eventTicket.updateMany({
        where: { id: currentRefund.eventTicketId, eventTicketOrderId: settledOrder.id, status: "ACTIVE" },
        data: { status: "REFUNDED", refundedAt: new Date() },
      });
      await takeBackKeptSeats(tx, settledOrder.id, [currentRefund.eventTicketId]);
      if (newStatus === "refunded") {
        await tx.eventTicketOrder.update({ where: { id: settledOrder.id }, data: { status: "REFUNDED" } });
      }
    } else if (settledOrder && newStatus === "refunded") {
      await tx.eventTicketOrder.update({ where: { id: settledOrder.id }, data: { status: "REFUNDED" } });
      await tx.eventTicket.updateMany({ where: { eventTicketOrderId: settledOrder.id, status: { in: ["ACTIVE", "CANCELLED"] } }, data: { status: "REFUNDED", refundedAt: new Date() } });
      const refunded = await tx.eventTicket.findMany({ where: { eventTicketOrderId: settledOrder.id, status: "REFUNDED" }, select: { id: true } });
      await takeBackKeptSeats(tx, settledOrder.id, refunded.map((ticket) => ticket.id));
    }

    if (newStatus === "refunded") {
      await applyPlanPurchaseRefund(tx, payment.id, currentRefund.requestedByUserId);
      await applyBannerRefund(tx, payment.id, currentRefund.requestedByUserId);
      await applyFeaturedRefund(tx, payment.id, currentRefund.requestedByUserId);
      await applyAddOnRefund(tx, payment.id, currentRefund.requestedByUserId);
    }

    const updatedRefund = await tx.refund.update({
      where: { id: refundId },
      data: { status: "SUCCEEDED", completedAt: new Date(), providerRefundId: providerRefundId ?? currentRefund.providerRefundId },
    });
    // Managed payments: the organizer's share of this refund leaves the ledger in the same transaction.
    await postRefundDebit(tx, refundId);
    await postRefundFee(tx, refundId);

    const stallBooking = await tx.stallBooking.findUnique({ where: { paymentId: payment.id } });
    if (stallBooking) {
      await tx.stallBooking.update({ where: { id: stallBooking.id }, data: { paymentStatus: newStatus } });
      if (newStatus === "refunded") {
        await tx.stallInstalment.updateMany({ where: { paidPaymentId: payment.id }, data: { status: "REFUNDED" } });
      }
      // Only a FULL refund releases the stall/participation. Serialize this
      // inventory mutation with stall selection, withdrawal and expiry, and
      // release only if the stall is still sold for this exact participation.
      // A stale refund must never clear a newer reservation/assignment.
      if (newStatus === "refunded" && stallBooking.exhibitionExhibitorId) {
        await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "stalls" WHERE "id" = ${stallBooking.stallId} FOR UPDATE`;
        // A participation can have multiple attempts. Refunding an older
        // late capture must not release inventory if a newer attempt settled.
        const otherSettledBooking = await tx.stallBooking.findFirst({
          where: {
            exhibitionExhibitorId: stallBooking.exhibitionExhibitorId,
            id: { not: stallBooking.id },
            payment: { is: { status: { in: ["paid", "partially_refunded"] } } },
            // Money kept from a payment plan that has ended holds no stall.
            AND: [LIVE_STALL_BOOKING],
          },
          select: { id: true },
        });
        if (!otherSettledBooking) {
          const released = await tx.stall.updateMany({
            where: {
              id: stallBooking.stallId,
              status: "sold",
              exhibitionExhibitorId: stallBooking.exhibitionExhibitorId,
            },
            data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
          });
          if (released.count === 1) {
            await tx.exhibitionExhibitor.updateMany({
              where: { id: stallBooking.exhibitionExhibitorId, status: "confirmed" },
              data: { status: "cancelled" },
            });
            await endStallSchedules(tx, { participationId: stallBooking.exhibitionExhibitorId, stallId: stallBooking.stallId });
          }
        }
      }
    }

    return { refund: updatedRefund, payment: updatedPayment, applied: true as const };
  });

  if (result.applied) {
    await logAudit({
      actorUserId: result.refund.requestedByUserId,
      action: "refund.succeeded",
      entityType: "Payment",
      entityId: result.payment.id,
      metadata: { refundId: result.refund.id, amount: Number(result.refund.amount), paymentStatus: result.payment.status },
    });
  }

  return { refund: result.refund, payment: result.payment };
}

/** Marks a refund FAILED without overwriting a concurrent terminal outcome. */
export async function finalizeRefundFailure(refundId: string, failureReason: string, authorize?: RefundAuthorization, providerRefundId?: string): Promise<{ refund: Refund; payment: Payment }> {
  const result = await prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    const refund = await tx.refund.findUnique({ where: { id: refundId } });
    if (!refund) throw new RefundError("REFUND_NOT_FOUND", "Refund not found");

    // Use the same payment-row lock as success finalization so success and
    // failure callbacks serialize before deciding which terminal state wins.
    await tx.$queryRawUnsafe<Payment[]>("SELECT * FROM \"payments\" WHERE \"id\" = $1 FOR UPDATE", refund.paymentId);

    const currentRefund = await tx.refund.findUnique({ where: { id: refundId } });
    if (!currentRefund) throw new RefundError("REFUND_NOT_FOUND", "Refund not found");
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: currentRefund.paymentId } });

    if (currentRefund.status !== "PROCESSING" && currentRefund.status !== "REQUESTED") {
      return { refund: currentRefund, payment, applied: false as const };
    }

    const updatedRefund = await tx.refund.update({
      where: { id: refundId },
      data: { status: "FAILED", failureReason, completedAt: new Date(), ...(providerRefundId ? { providerRefundId } : {}) },
    });
    return { refund: updatedRefund, payment, applied: true as const };
  });

  if (result.applied) {
    await logAudit({
      actorUserId: result.refund.requestedByUserId,
      action: "refund.failed",
      entityType: "Payment",
      entityId: result.payment.id,
      metadata: { refundId: result.refund.id, amount: Number(result.refund.amount), failureReason },
    });
    void sendOpsAlert({
      kind: "refund_failed",
      key: `refund_failed:${result.refund.id}`,
      summary: "A refund failed and needs a manual look",
      details: { refundId: result.refund.id, paymentId: result.payment.id },
    });
  }

  return { refund: result.refund, payment: result.payment };
}
