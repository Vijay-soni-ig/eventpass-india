import type { EventPromoCode, Prisma } from "@prisma/client";

/** Codes are typed by hand, so they are compared upper-case with no spaces. */
export function normalizePromoCode(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

export const PROMO_CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/;

export type PromoRejection =
  | "PROMO_NOT_FOUND"
  | "PROMO_INACTIVE"
  | "PROMO_NOT_STARTED"
  | "PROMO_EXPIRED"
  | "PROMO_EXHAUSTED"
  | "PROMO_ALREADY_USED"
  | "PROMO_NOTHING_TO_DISCOUNT";

export const PROMO_MESSAGES: Record<PromoRejection, string> = {
  PROMO_NOT_FOUND: "This promo code is not valid for this event",
  PROMO_INACTIVE: "This promo code is no longer active",
  PROMO_NOT_STARTED: "This promo code is not active yet",
  PROMO_EXPIRED: "This promo code has expired",
  PROMO_EXHAUSTED: "This promo code has been fully used",
  PROMO_ALREADY_USED: "You have already used this promo code",
  PROMO_NOTHING_TO_DISCOUNT: "This promo code does not apply to a free order",
};

export class PromoCodeError extends Error {
  constructor(readonly code: PromoRejection) {
    super(code);
  }
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** The money a code takes off a subtotal, never more than the subtotal. */
export function computePromoDiscount(promo: Pick<EventPromoCode, "discountType" | "discountValue">, subtotal: number): number {
  const value = Number(promo.discountValue);
  const raw = promo.discountType === "PERCENT" ? subtotal * (value / 100) : value;
  return round2(Math.min(Math.max(raw, 0), subtotal));
}

/** Orders that still count against a code: anything that has not failed, been cancelled or been refunded. */
const COUNTED_ORDER_STATUSES = ["PAYMENT_PENDING", "PAID"] as const;

/**
 * Checks a code for one buyer and one subtotal. Call inside the checkout
 * transaction after the Event row is locked, so two buyers cannot both take
 * the last redemption. Returns the promo and the discount.
 */
export async function resolvePromoCode(
  tx: Prisma.TransactionClient,
  args: { eventId: string; code: string; userId: string; subtotal: number; now: Date },
): Promise<{ promo: EventPromoCode; discountAmount: number }> {
  const promo = await tx.eventPromoCode.findUnique({ where: { eventId_code: { eventId: args.eventId, code: normalizePromoCode(args.code) } } });
  if (!promo) throw new PromoCodeError("PROMO_NOT_FOUND");
  if (!promo.active) throw new PromoCodeError("PROMO_INACTIVE");
  if (promo.startsAt && promo.startsAt > args.now) throw new PromoCodeError("PROMO_NOT_STARTED");
  if (promo.expiresAt && promo.expiresAt <= args.now) throw new PromoCodeError("PROMO_EXPIRED");
  if (args.subtotal <= 0) throw new PromoCodeError("PROMO_NOTHING_TO_DISCOUNT");

  const used = await tx.eventTicketOrder.count({ where: { promoCodeId: promo.id, status: { in: [...COUNTED_ORDER_STATUSES] } } });
  if (promo.maxRedemptions !== null && used >= promo.maxRedemptions) throw new PromoCodeError("PROMO_EXHAUSTED");
  const usedByBuyer = await tx.eventTicketOrder.count({ where: { promoCodeId: promo.id, userId: args.userId, status: { in: [...COUNTED_ORDER_STATUSES] } } });
  if (usedByBuyer > 0) throw new PromoCodeError("PROMO_ALREADY_USED");

  return { promo, discountAmount: computePromoDiscount(promo, args.subtotal) };
}
