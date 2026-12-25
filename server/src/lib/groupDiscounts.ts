import type { EventPromoCode, Prisma } from "@prisma/client";
import { resolvePromoCode } from "./promoCodes";

/** At most this many tiers per event; more only confuses buyers. */
export const MAX_GROUP_DISCOUNT_TIERS = 5;

export type GroupDiscountTier = { minQuantity: number; percentOff: number };

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** The best tier an order of `quantity` tickets reaches, or null. */
export function bestGroupTier(tiers: GroupDiscountTier[], quantity: number): GroupDiscountTier | null {
  let best: GroupDiscountTier | null = null;
  for (const tier of tiers) {
    if (quantity >= tier.minQuantity && (!best || tier.minQuantity > best.minQuantity)) best = tier;
  }
  return best;
}

/** The money a group tier takes off a subtotal, never more than the subtotal. */
export function computeGroupDiscount(tier: GroupDiscountTier, subtotal: number): number {
  return round2(Math.min(Math.max(subtotal * (tier.percentOff / 100), 0), subtotal));
}

export async function listGroupTiers(tx: Prisma.TransactionClient, eventId: string): Promise<GroupDiscountTier[]> {
  const rows = await tx.eventGroupDiscount.findMany({ where: { eventId }, orderBy: { minQuantity: "asc" }, select: { minQuantity: true, percentOff: true } });
  return rows.map((row) => ({ minQuantity: row.minQuantity, percentOff: Number(row.percentOff) }));
}

export type TicketDiscount = {
  discountAmount: number;
  promo: EventPromoCode | null;
  group: GroupDiscountTier | null;
  /** The buyer typed a valid code, but the group discount saves more, so the code was not used. */
  promoSkipped: boolean;
};

/**
 * The one discount a ticket order gets: a promo code or a group discount, whichever takes more off.
 * They never combine. A code the buyer typed is still checked first, so a bad code is reported even when a
 * group discount would apply. When the group discount wins the code is not used and does not count as redeemed.
 */
export async function resolveTicketDiscount(
  tx: Prisma.TransactionClient,
  args: { eventId: string; userId: string; quantity: number; subtotal: number; promoCode?: string | null; now: Date; lock?: boolean },
): Promise<TicketDiscount> {
  const promoResult = args.promoCode
    ? await resolvePromoCode(tx, { eventId: args.eventId, code: args.promoCode, userId: args.userId, subtotal: args.subtotal, now: args.now, lock: args.lock })
    : null;
  const tier = args.subtotal > 0 ? bestGroupTier(await listGroupTiers(tx, args.eventId), args.quantity) : null;
  const groupAmount = tier ? computeGroupDiscount(tier, args.subtotal) : 0;
  const promoAmount = promoResult?.discountAmount ?? 0;
  if (tier && groupAmount > promoAmount) {
    return { discountAmount: groupAmount, promo: null, group: tier, promoSkipped: promoResult !== null };
  }
  return { discountAmount: promoAmount, promo: promoResult?.promo ?? null, group: null, promoSkipped: false };
}

/** The order columns that record which discount applied. */
export function discountOrderData(discount: TicketDiscount) {
  return {
    discountAmount: discount.discountAmount,
    promoCodeId: discount.promo?.id ?? null,
    groupDiscountMinQuantity: discount.group?.minQuantity ?? null,
    groupDiscountPercent: discount.group?.percentOff ?? null,
  };
}

/** What the invoice calls the discount line: the promo code, or the group tier that applied. */
export function invoiceDiscountLabel(order: { promoCode?: { code: string } | null; groupDiscountMinQuantity: number | null; groupDiscountPercent: Prisma.Decimal | number | null }): string | null {
  if (order.groupDiscountMinQuantity !== null && order.groupDiscountPercent !== null) {
    return `Group discount (${Number(order.groupDiscountPercent)}% off ${order.groupDiscountMinQuantity}+ tickets)`;
  }
  return order.promoCode ? `Promo code ${order.promoCode.code}` : null;
}
