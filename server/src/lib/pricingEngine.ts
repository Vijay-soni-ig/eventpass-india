import { getActivePricingVersion } from "./pricingVersion";
import type { FeePayer, Prisma, ProcessingFeePayer } from "@prisma/client";

export interface PricingBreakdown {
  baseAmount: number;
  platformFeeAmount: number;
  /**
   * Estimated payment-gateway fee for this order. Added to what the customer
   * pays only when `processingFeePaidBy` is "buyer"; otherwise the organizer
   * absorbs it and it is deducted from `organizerAmount`.
   */
  gatewayFeeAmount: number;
  taxAmount: number;
  discountAmount: number;
  /** The customer-payable total — what `Payment.amount` is set to. */
  totalAmount: number;
  /** What the organizer is owed for this transaction. */
  organizerAmount: number;
  /** ExhibitTix's own revenue from this transaction. */
  platformRevenueAmount: number;
  pricingVersionId: string;
  feePaidBy: FeePayer;
  processingFeePaidBy: ProcessingFeePayer;
}

export interface PricingOptions {
  /**
   * Who pays the payment processing fee for this order. Comes from the
   * Event's own setting (ticketProcessingFeePaidBy or stallProcessingFeePaidBy),
   * never from the client. Defaults to the organizer.
   */
  processingFeePaidBy?: ProcessingFeePayer;
  /**
   * The buyer pays the organizer directly (UPI or bank), so no gateway takes a
   * processing fee: none is added for the buyer or deducted from the organizer.
   */
  noProcessingFee?: boolean;
  /**
   * An organizer promo code's discount, already validated and computed on the
   * server (see lib/promoCodes.ts). Taken off what the buyer pays and off what
   * the organizer is owed; never more than the base amount.
   */
  discountAmount?: number;
}

/**
 * Rounds to 2 decimal places (paise-level precision for INR), applied at
 * every intermediate step to avoid floating-point drift accumulating across
 * a multi-term calculation. This mirrors the rounding discipline the
 * pre-existing codebase already used for money (e.g. razorpay.ts's
 * `Math.round(amount * 100)` paise conversion) — plain JS `number` is the
 * established pattern throughout this project's money handling (every
 * route already does `Number(ticketType.price)` etc.), so the pricing
 * engine follows that same convention rather than introducing a different
 * arithmetic strategy (e.g. decimal.js) used nowhere else in the codebase.
 * Persisted storage remains Prisma's Decimal(10,2) either way.
 */
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * THE single authoritative pricing calculation. Both ticket and stall
 * payment creation call this exact function — see routes/bookings.ts and
 * routes/exhibitorParticipations.ts, which both go through
 * lib/paymentService.ts's createOrderForPayment(), which calls this. There
 * is no other place in the codebase that computes a charged amount.
 *
 * `baseAmount` must already be a trusted, server-computed figure (e.g.
 * `ticketType.price * quantity` read fresh from the database) — this
 * function never accepts or trusts anything from a client request.
 */
export async function calculatePricing(baseAmount: number, options: PricingOptions = {}, db?: Prisma.TransactionClient): Promise<PricingBreakdown> {
  const pricingVersion = await getActivePricingVersion(db);
  // "split" has no ratio configured anywhere, and the previous handling
  // charged the buyer the fee AND deducted it from the organizer while
  // recording it once. Refuse it outright rather than double-charge.
  if (pricingVersion.feePaidBy === "split") {
    throw new Error(`PricingVersion "${pricingVersion.code}" uses feePaidBy=split, which is not supported. Use organizer or attendee.`);
  }
  const processingFeePaidBy: ProcessingFeePayer = options.processingFeePaidBy ?? "organizer";

  let platformFeeAmount = 0;
  const feePercent = pricingVersion.platformFeePercent ? Number(pricingVersion.platformFeePercent) : 0;
  const feeFixed = pricingVersion.platformFeeFixedAmount ? Number(pricingVersion.platformFeeFixedAmount) : 0;
  switch (pricingVersion.platformFeeType) {
    case "none":
      platformFeeAmount = 0;
      break;
    case "fixed":
      platformFeeAmount = feeFixed;
      break;
    case "percentage":
      platformFeeAmount = round2(baseAmount * (feePercent / 100));
      break;
    case "percentage_plus_fixed":
      platformFeeAmount = round2(baseAmount * (feePercent / 100)) + feeFixed;
      break;
  }
  platformFeeAmount = round2(platformFeeAmount);

  // Deliberately NOT "0% tax" — taxMode === "none" means tax has not been
  // configured at all (a genuine, unresolved business/legal question), so
  // no tax amount is computed, not even a zero one derived from a rate.
  // TicketType.taxPercent is intentionally never read here — see that
  // field's own schema comment.
  let taxAmount = 0;
  if (pricingVersion.taxMode === "configured") {
    const taxPercent = pricingVersion.taxPercent ? Number(pricingVersion.taxPercent) : 0;
    const discountedBase = baseAmount - round2(Math.min(Math.max(options.discountAmount ?? 0, 0), baseAmount));
    const taxableBase = pricingVersion.taxBasis === "base_plus_fee" ? discountedBase + platformFeeAmount : discountedBase;
    taxAmount = round2(taxableBase * (taxPercent / 100));
  }

  // Only an organizer promo code produces a discount, and it is capped at the
  // base amount so the total can reach zero but never go below it.
  const discountAmount = round2(Math.min(Math.max(options.discountAmount ?? 0, 0), baseAmount));

  const attendeePaysFee = pricingVersion.feePaidBy === "attendee";
  const organizerPaysFee = pricingVersion.feePaidBy === "organizer";

  // What the buyer pays before any processing fee.
  const amountBeforeProcessing = round2(baseAmount + (attendeePaysFee ? platformFeeAmount : 0) + taxAmount - discountAmount);

  // Payment processing fee. The gateway charges its rate on the full amount
  // captured, so when the buyer pays it the total is grossed up: the
  // organizer still nets the same amount as before the fee was added.
  const processingRate = options.noProcessingFee ? 0 : pricingVersion.processingFeePercent ? Number(pricingVersion.processingFeePercent) / 100 : 0;
  let gatewayFeeAmount = 0;
  let totalAmount = amountBeforeProcessing;
  if (amountBeforeProcessing > 0 && processingRate > 0 && processingRate < 1) {
    if (processingFeePaidBy === "buyer") {
      totalAmount = round2(amountBeforeProcessing / (1 - processingRate));
      gatewayFeeAmount = round2(totalAmount - amountBeforeProcessing);
    } else {
      gatewayFeeAmount = round2(amountBeforeProcessing * processingRate);
    }
  }

  const organizerAmount = round2(
    baseAmount - discountAmount - (organizerPaysFee ? platformFeeAmount : 0) - (processingFeePaidBy === "organizer" ? gatewayFeeAmount : 0)
  );
  const platformRevenueAmount = platformFeeAmount;

  return {
    baseAmount: round2(baseAmount),
    platformFeeAmount,
    gatewayFeeAmount,
    taxAmount,
    discountAmount,
    totalAmount,
    organizerAmount,
    platformRevenueAmount,
    pricingVersionId: pricingVersion.id,
    feePaidBy: pricingVersion.feePaidBy,
    processingFeePaidBy,
  };
}
