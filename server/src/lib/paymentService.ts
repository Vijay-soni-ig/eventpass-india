import { logAudit } from "./audit";
import { Prisma, type ProcessingFeePayer } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { prisma } from "./prisma";
import { getProviderForPayment, resolveCheckoutAccount } from "./paymentAccounts";
import { calculatePricing, type PricingBreakdown } from "./pricingEngine";
import { issueEventTicketsForPaidOrder } from "./eventTicketIssuance";
import { enqueueTicketConfirmation } from "./eventTicketConfirmation";
import { enqueueStallPaidAlert, enqueueTicketSoldAlert } from "./organizerAlerts";
import { enqueueStallBookingConfirmed, enqueueStallPaymentFailed } from "./exhibitorLifecycleNotificationService";
import { applyPlanPurchaseOutcome } from "./planPurchaseSettlement";
import { applyAddOnOutcome } from "./addOnSettlement";
import { applyBannerPaymentOutcome } from "./bannerSettlement";
import { applyFeaturedPaymentOutcome } from "./featuredSettlement";
import { postSaleCredit } from "./organizerLedger";
import { settleStallInstalment, startStallSchedule } from "./stallPaymentPlans";
import { reservedAtWithGrace } from "./stallReservationExpiry";

/** Provider of a payment with nothing to pay: it never reaches a gateway. */
export const FREE_PAYMENT_PROVIDER = "free";

/**
 * Creates a Payment row in "created" status and asks the configured
 * provider to open a real order against it. Nothing here ever sets a
 * payment to "paid" — that only ever happens in applyPaymentOutcome, driven
 * by a verified signature (checkout callback) or a verified webhook.
 *
 * `baseAmount` must already be a trusted, server-computed figure. Both the
 * ticket and stall flows funnel through this shared pricing entry point.
 * The gateway order amount is the pricing engine's `totalAmount` (customer-
 * payable), not the bare base amount.
 */
/**
 * Persist a payment attempt before any external provider call. Callers that
 * need to claim scarce inventory can attach this durable payment to the
 * booking in the same transaction before opening the provider order.
 */
export async function createPaymentRecord(params: {
  baseAmount: number;
  currency?: string;
  /** From the Event's own setting; never from the client. */
  processingFeePaidBy?: ProcessingFeePayer;
  /** The organizer who is selling. Their connected payment account collects the money. */
  organizerId: string;
  /** A promo code's discount, already checked by the caller. */
  discountAmount?: number;
}) {
  const currency = params.currency ?? "INR";
  const breakdown = await calculatePricing(params.baseAmount, { processingFeePaidBy: params.processingFeePaidBy, discountAmount: params.discountAmount ?? 0 });
  // A free order never reaches a gateway, so it never needs a connected account.
  const { provider, paymentAccountId, collectedForOrganizerId } = breakdown.totalAmount > 0
    ? await resolveCheckoutAccount(params.organizerId)
    : { provider: { name: FREE_PAYMENT_PROVIDER }, paymentAccountId: null, collectedForOrganizerId: null };
  const payment = await prisma.payment.create({
    data: {
      ...pricingBreakdownToPaymentData(breakdown),
      currency,
      provider: provider.name,
      paymentAccountId,
      collectedForOrganizerId,
      status: "created",
    },
  });
  return { payment, breakdown };
}

/**
 * Open the external order for an already-persisted payment. Provider order
 * creation happens only after the caller has committed its booking claim.
 */
export async function createProviderOrderForPayment(params: {
  paymentId: string;
  notes?: Record<string, string>;
}) {
  const payment = await prisma.payment.findUnique({ where: { id: params.paymentId } });
  if (!payment) throw new Error("PAYMENT_NOT_FOUND");
  const provider = await getProviderForPayment(payment);
  if (payment.providerOrderId) {
    return {
      payment,
      order: {
        providerOrderId: payment.providerOrderId,
        publicKey: provider.publicKey,
        amount: Number(payment.amount),
        currency: payment.currency,
        provider: payment.provider,
      },
    };
  }

  let order: Awaited<ReturnType<typeof provider.createOrder>>;
  try {
    order = await provider.createOrder({
      amount: Number(payment.amount),
      currency: payment.currency,
      receipt: payment.id,
      notes: params.notes,
    });
  } catch (error) {
    // A failed provider initialization is a durable failed attempt, not a
    // permanently pending checkout.
    try {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { status: "failed" },
      });
    } catch {
      // Preserve the original provider error.
    }
    throw error;
  }

  const updated = await prisma.payment.update({
    where: { id: payment.id },
    data: { providerOrderId: order.providerOrderId, metadata: order.raw as Prisma.InputJsonValue },
  });
  return {
    payment: updated,
    order: {
      providerOrderId: order.providerOrderId,
      publicKey: provider.publicKey,
      amount: Number(payment.amount),
      currency: payment.currency,
      provider: provider.name,
    },
  };
}

/**
 * Standard payment creation for flows that do not need a prior inventory
 * claim. Inventory-sensitive exhibitor flows use the two-stage helpers above.
 */
export async function createOrderForPayment(params: {
  baseAmount: number;
  currency?: string;
  notes?: Record<string, string>;
  processingFeePaidBy?: ProcessingFeePayer;
  organizerId: string;
}) {
  const { payment, breakdown } = await createPaymentRecord(params);
  const opened = await createProviderOrderForPayment({ paymentId: payment.id, notes: params.notes });
  return { ...opened, breakdown };
}

export function pricingBreakdownToPaymentData(breakdown: PricingBreakdown) {
  return {
    amount: breakdown.totalAmount,
    baseAmount: breakdown.baseAmount,
    platformFeeAmount: breakdown.platformFeeAmount,
    gatewayFeeAmount: breakdown.gatewayFeeAmount,
    taxAmount: breakdown.taxAmount,
    discountAmount: breakdown.discountAmount,
    organizerAmount: breakdown.organizerAmount,
    platformRevenueAmount: breakdown.platformRevenueAmount,
    feePaidBy: breakdown.feePaidBy,
    processingFeePaidBy: breakdown.processingFeePaidBy,
    pricingVersionId: breakdown.pricingVersionId,
  };
}

type Outcome = "paid" | "failed" | "cancelled" | "refunded";

/** Single payment-state transition point for verified provider outcomes. */
async function applyPaymentOutcomeInner(
  paymentId: string,
  outcome: Outcome,
  details: { providerPaymentId?: string; failureReason?: string; attemptOnly?: boolean } = {},
  transaction?: Prisma.TransactionClient
) {
  const apply = async (tx: Prisma.TransactionClient) => {
    // Serialize competing provider callbacks before reading payment/order state.
    // Without this lock, two captured webhooks can both observe a pending
    // payment; the second then sees the first callback's CONVERTED reservation
    // and incorrectly treats the same valid payment as a late capture.
    await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`;
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: { eventTicketOrder: { include: { reservations: { select: { id: true }, orderBy: { id: "asc" } } } }, stallBooking: { include: { exhibitionExhibitor: true, instalment: { include: { schedule: { select: { status: true } } } } } }, planPurchase: true, addOnPurchase: true, homepageBanner: true, featuredListing: true },
    });
    if (!payment) return { applied: false as const, reason: "PAYMENT_NOT_FOUND" as const };

    // A provider can capture funds after our local checkout attempt was
    // cancelled (for example, a webhook arrives after the stale-attempt retry
    // window). Record that money as paid, but do NOT confirm the booking or
    // mutate inventory: the caller must run the compensation refund pipeline.
    if (payment.status === "cancelled" && outcome === "paid") {
      if (!details.providerPaymentId && !payment.providerPaymentId) {
        return { applied: false as const, reason: "MISSING_PROVIDER_PAYMENT_ID" as const, payment };
      }
      if (payment.providerPaymentId && details.providerPaymentId && payment.providerPaymentId !== details.providerPaymentId) {
        return { applied: false as const, reason: "PROVIDER_PAYMENT_ID_MISMATCH" as const, payment };
      }
      const capturedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: { status: "paid", providerPaymentId: details.providerPaymentId ?? payment.providerPaymentId },
      });
      // The money did arrive, so the organizer is credited; the compensation refund then takes it back out.
      await postSaleCredit(tx, payment.id);
      return {
        applied: true as const,
        payment: capturedPayment,
        requiresRefund: true as const,
        refundReason: "Provider captured funds after this payment attempt had already been cancelled; booking inventory was not reactivated",
      };
    }

    // Other terminal payment states cannot be revived or re-applied.
    if (["paid", "partially_refunded", "refunded", "cancelled"].includes(payment.status)) {
      return { applied: false as const, reason: "ALREADY_TERMINAL" as const, payment };
    }

    // Paid/refunded outcomes must carry a provider payment identity. This
    // prevents a malformed or forged success transition from settling money
    // without a gateway-side payment reference.
    if ((outcome === "paid" || outcome === "refunded") && !details.providerPaymentId && !payment.providerPaymentId) {
      return { applied: false as const, reason: "MISSING_PROVIDER_PAYMENT_ID" as const, payment };
    }

    const nextStatus: Outcome = outcome;
    // One declined card is not the end of the checkout: the gateway keeps the order open and the buyer may pay with
    // another card. A failed ATTEMPT records the failure on the payment, but must not release what the buyer is still
    // paying for (ticket holds, the plan or add-on being bought). Otherwise a retry that succeeds finds nothing to
    // confirm: money taken, no ticket. Holds still end on their own clock.
    const attemptOnlyFailure = nextStatus === "failed" && details.attemptOnly === true;
    let requiresRefund = false;
    let refundReason: string | undefined;

    // A reservation is inventory, not merely a checkout hint. A verified
    // payment callback can arrive after the 10-minute reservation window has
    // expired (or after another request has cancelled it). Never issue a
    // ticket from released inventory. The payment remains financially
    // authoritative as "paid", the order is held out of the PAID state, and
    // the caller is instructed to run the normal refund pipeline.
    // An order covers one reservation per ticket type. It is all-or-nothing:
    // if any of its holds was released, none of its tickets are issued.
    const orderReservationIds = payment.eventTicketOrder?.reservations.map((reservation) => reservation.id) ?? [];
    if (payment.eventTicketOrder && nextStatus === "paid") {
      // Lock in id order, the same order checkout creation uses, so two writers cannot deadlock.
      const lockedRows = orderReservationIds.length > 0
        ? await tx.$queryRaw<Array<{ id: string; status: string; expiresAt: Date }>>`
            SELECT "id", "status", "expiresAt"
            FROM "event_ticket_reservations"
            WHERE "id" IN (${Prisma.join(orderReservationIds)})
            ORDER BY "id"
            FOR UPDATE
          `
        : [];
      const now = new Date();
      if (
        lockedRows.length === 0 ||
        lockedRows.length !== orderReservationIds.length ||
        lockedRows.some((row) => row.status !== "ACTIVE" || row.expiresAt <= now)
      ) {
        requiresRefund = true;
        refundReason = "Event ticket reservation expired or was cancelled before payment confirmation";
      }
    }

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: nextStatus,
        providerPaymentId: details.providerPaymentId ?? payment.providerPaymentId,
        failureReason: nextStatus === "failed" ? (details.failureReason ?? null) : payment.failureReason,
      },
    });

    // Managed payments: the organizer's share is credited in the same transaction that marks the payment paid.
    if (nextStatus === "paid") await postSaleCredit(tx, payment.id);

    if (payment.eventTicketOrder && !attemptOnlyFailure) {
      const order = payment.eventTicketOrder;
      const nextOrderStatus =
        nextStatus === "paid"
          ? requiresRefund
            ? "FAILED"
            : "PAID"
          : nextStatus === "failed"
            ? "FAILED"
            : nextStatus === "cancelled"
              ? "CANCELLED"
              : nextStatus === "refunded"
                ? "REFUNDED"
                : "PAYMENT_PENDING";
      await tx.eventTicketOrder.update({ where: { id: order.id }, data: { status: nextOrderStatus } });
      if (nextStatus === "paid" && !requiresRefund) {
        await tx.eventTicketReservation.updateMany({ where: { id: { in: orderReservationIds } }, data: { status: "CONVERTED" } });
        await issueEventTicketsForPaidOrder(tx, order.id);
        await enqueueTicketConfirmation(tx, order.id);
        await enqueueTicketSoldAlert(tx, order.id);
      } else if (nextStatus === "failed" || nextStatus === "cancelled") {
        await tx.eventTicketReservation.updateMany({ where: { id: { in: orderReservationIds } }, data: { status: "CANCELLED", cancelledAt: new Date() } });
      }
    }

    if (payment.planPurchase && !attemptOnlyFailure) {
      await applyPlanPurchaseOutcome(tx, payment.planPurchase, nextStatus, payment.id);
    }

    if (payment.addOnPurchase && !attemptOnlyFailure) {
      await applyAddOnOutcome(tx, payment.addOnPurchase, nextStatus, payment.id);
    }

    if (payment.homepageBanner) {
      await applyBannerPaymentOutcome(tx, payment.homepageBanner, nextStatus, payment.id);
    }

    if (payment.featuredListing) {
      const featured = await applyFeaturedPaymentOutcome(tx, payment.featuredListing, nextStatus, payment.id);
      if (featured.refundReason) {
        requiresRefund = true;
        refundReason = featured.refundReason;
      }
    }

    if (payment.stallBooking) {
      const booking = payment.stallBooking;
      await tx.stallBooking.update({
        where: { id: booking.id },
        data: { paymentStatus: nextStatus === "cancelled" ? "cancelled" : nextStatus },
      });

      const { instalment } = booking;
      if (instalment && instalment.number > 0) {
        // A later part of a payment plan: the stall is theirs already, so nothing but the part itself changes.
        if (nextStatus === "paid") {
          const refuse = await settleStallInstalment(tx, booking, instalment.id, payment.id);
          if (refuse) {
            requiresRefund = true;
            refundReason = refuse;
          } else {
            await enqueueStallPaidAlert(tx, booking.exhibitionExhibitorId!, payment.id);
          }
        }
      } else if (nextStatus === "paid") {
        // A captured payment may arrive after this reservation was released
        // or reassigned. Serialize against every inventory writer and confirm
        // this exact booking still owns the reserved stall before marking it sold.
        const lockedStalls = await tx.$queryRawUnsafe<Array<{ id: string; status: string; exhibitionExhibitorId: string | null }>>(
          'SELECT "id", "status", "exhibitionExhibitorId" FROM "stalls" WHERE "id" = $1 FOR UPDATE',
          booking.stallId
        );
        const lockedStall = lockedStalls[0];
        const ownsReservation = Boolean(lockedStall && lockedStall.status === "reserved" &&
          lockedStall.exhibitionExhibitorId === booking.exhibitionExhibitorId && (!instalment || instalment.schedule.status === "PENDING"));
        if (!ownsReservation) {
          requiresRefund = true;
          refundReason = "Captured exhibitor payment arrived after its stall reservation was released or reassigned";
        } else {
          const sold = await tx.stall.updateMany({
            where: { id: booking.stallId, status: "reserved", exhibitionExhibitorId: booking.exhibitionExhibitorId },
            data: { status: "sold", reservedAt: null },
          });
          if (sold.count !== 1) {
            requiresRefund = true;
            refundReason = "Captured exhibitor payment could not claim its original stall reservation";
          } else if (booking.exhibitionExhibitorId) {
            // "stall_reserved" is where a failed first attempt puts the participation back; a retry that then
            // succeeds still owns the stall (checked above), so it must be confirmed, not refunded.
            const confirmed = await tx.exhibitionExhibitor.updateMany({
              where: { id: booking.exhibitionExhibitorId, status: { in: ["payment_pending", "stall_reserved"] } },
              data: { status: "confirmed", confirmedAt: new Date() },
            });
            if (confirmed.count !== 1) {
              requiresRefund = true;
              refundReason = "Captured exhibitor payment no longer matches a payment-pending participation";
            } else {
              const next = instalment ? await startStallSchedule(tx, instalment, payment.id) : "";
              await enqueueStallBookingConfirmed(tx, booking.exhibitionExhibitorId, payment.id, null, next);
              await enqueueStallPaidAlert(tx, booking.exhibitionExhibitorId, payment.id);
            }
          }
        }
      } else if (nextStatus === "failed" || nextStatus === "cancelled") {
        if (booking.exhibitionExhibitorId) {
          const reverted = await tx.exhibitionExhibitor.updateMany({
            where: { id: booking.exhibitionExhibitorId, status: "payment_pending" },
            data: { status: "stall_reserved" },
          });
          // Their hour may have run out while they were paying: leave time to try again.
          if (reverted.count === 1) {
            const held = await tx.stall.findFirst({ where: { id: booking.stallId, status: "reserved", exhibitionExhibitorId: booking.exhibitionExhibitorId }, select: { reservedAt: true } });
            if (held) {
              await tx.stall.updateMany({
                where: { id: booking.stallId, status: "reserved", exhibitionExhibitorId: booking.exhibitionExhibitorId },
                data: { reservedAt: reservedAtWithGrace(held.reservedAt) },
              });
            }
          }
          if (reverted.count === 1 && nextStatus === "failed") {
            await enqueueStallPaymentFailed(tx, booking.exhibitionExhibitorId, payment.id, null);
          }
        }
      } else if (nextStatus === "refunded") {
        await tx.stall.updateMany({
          where: { id: booking.stallId },
          data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
        });
        if (booking.exhibitionExhibitorId) {
          await tx.exhibitionExhibitor.updateMany({
            where: { id: booking.exhibitionExhibitorId },
            data: { status: "cancelled" },
          });
        }
      }
    }

    return { applied: true as const, payment: updatedPayment, requiresRefund, refundReason };
  };
  return transaction ? apply(transaction) : prisma.$transaction(apply);
}

/**
 * Applies a verified payment outcome and records the state change in the audit trail. Callers that pass their
 * own transaction write their own audit entry after it commits (an audit row written before the commit could
 * describe a change that is later rolled back).
 */
export async function applyPaymentOutcome(
  paymentId: string,
  outcome: Outcome,
  details: { providerPaymentId?: string; failureReason?: string; attemptOnly?: boolean } = {},
  transaction?: Prisma.TransactionClient
) {
  const result = await applyPaymentOutcomeInner(paymentId, outcome, details, transaction);
  if (!transaction && result.applied) {
    await logAudit({
      actorUserId: null,
      action: `payment.${outcome}`,
      entityType: "Payment",
      entityId: paymentId,
      metadata: {
        status: result.payment.status,
        amount: String(result.payment.amount),
        currency: result.payment.currency,
        ...("requiresRefund" in result && result.requiresRefund ? { requiresRefund: true } : {}),
      },
    });
  }
  return result;
}

export async function recordWebhookEvent(params: {
  provider: string;
  providerEventId: string;
  eventType: string;
  payload: unknown;
  paymentId?: string;
}): Promise<{ isDuplicate: boolean; identityConflict: boolean }> {
  try {
    await prisma.paymentEvent.create({
      data: {
        provider: params.provider,
        providerEventId: params.providerEventId,
        eventType: params.eventType,
        payload: params.payload as Prisma.InputJsonValue,
        paymentId: params.paymentId,
      },
    });
    return { isDuplicate: false, identityConflict: false };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const existing = await prisma.paymentEvent.findFirst({
        where: { provider: params.provider, providerEventId: params.providerEventId },
      });
      if (!existing) throw err;

      // A provider event ID is an idempotency key, not permission to apply a
      // different signed payload to another Payment or Refund. Only an exact
      // replay of the durable event may enter the recovery path.
      const exactPayload =
        existing.eventType === params.eventType &&
        isDeepStrictEqual(existing.payload, params.payload);
      if (!exactPayload) return { isDuplicate: false, identityConflict: true };

      const requestedPaymentId = params.paymentId ?? null;
      if (existing.paymentId === requestedPaymentId) {
        return { isDuplicate: true, identityConflict: false };
      }

      // Older releases could durably record a recognized event with no local
      // Payment mapping and acknowledge it. If a later retry carries the same
      // signed payload after the mapping exists, claim that legacy null-linked
      // row for the now-resolved Payment so replay recovery remains compatible.
      if (existing.paymentId === null && requestedPaymentId !== null) {
        const claimed = await prisma.paymentEvent.updateMany({
          where: { id: existing.id, paymentId: null },
          data: { paymentId: requestedPaymentId },
        });
        if (claimed.count === 1) return { isDuplicate: true, identityConflict: false };

        const current = await prisma.paymentEvent.findUnique({ where: { id: existing.id } });
        if (
          current &&
          current.eventType === params.eventType &&
          current.paymentId === requestedPaymentId &&
          isDeepStrictEqual(current.payload, params.payload)
        ) {
          return { isDuplicate: true, identityConflict: false };
        }
      }

      return { isDuplicate: false, identityConflict: true };
    }
    throw err;
  }
}
