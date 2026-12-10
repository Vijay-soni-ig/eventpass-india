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
  | "PROMO_NOTHING_TO_DISCOUNT"
  | "PROMO_NOT_FOR_TICKETS"
  | "PROMO_NOT_FOR_STALLS"
  | "PROMO_STALL_NOT_FREE"
  | "PROMO_CHANGED";

export const PROMO_MESSAGES: Record<PromoRejection, string> = {
  PROMO_NOT_FOUND: "This promo code is not valid for this event",
  PROMO_INACTIVE: "This promo code is no longer active",
  PROMO_NOT_STARTED: "This promo code is not active yet",
  PROMO_EXPIRED: "This promo code has expired",
  PROMO_EXHAUSTED: "This promo code has been fully used",
  PROMO_ALREADY_USED: "You have already used this promo code",
  PROMO_NOTHING_TO_DISCOUNT: "This promo code does not apply to a free order",
  PROMO_NOT_FOR_TICKETS: "This promo code is for stall bookings only",
  PROMO_NOT_FOR_STALLS: "This promo code is for visitor tickets only",
  PROMO_STALL_NOT_FREE: "A promo code can lower a stall booking but not make it free",
  PROMO_CHANGED: "This promo code changed while you were paying. Try again",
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

/** Purchases that still count against a code: anything that has not failed, been cancelled or been refunded. */
const COUNTED_ORDER_STATUSES = ["PAYMENT_PENDING", "PAID"] as const;
const COUNTED_STALL_STATUSES = ["created", "pending", "paid", "partially_refunded"] as const;

/** Every live use of a code, visitor ticket orders and stall bookings together. */
export async function countPromoRedemptions(tx: Prisma.TransactionClient, promoId: string): Promise<number> {
  const [orders, stalls] = await Promise.all([
    tx.eventTicketOrder.count({ where: { promoCodeId: promoId, status: { in: [...COUNTED_ORDER_STATUSES] } } }),
    tx.stallBooking.count({ where: { promoCodeId: promoId, paymentStatus: { in: [...COUNTED_STALL_STATUSES] } } }),
  ]);
  return orders + stalls;
}

/** Live uses of several codes at once, for the organizer's list. */
export async function countPromoRedemptionsMany(tx: Prisma.TransactionClient, promoIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (promoIds.length === 0) return counts;
  const [orders, stalls] = await Promise.all([
    tx.eventTicketOrder.groupBy({ by: ["promoCodeId"], where: { promoCodeId: { in: promoIds }, status: { in: [...COUNTED_ORDER_STATUSES] } }, _count: { _all: true } }),
    tx.stallBooking.groupBy({ by: ["promoCodeId"], where: { promoCodeId: { in: promoIds }, paymentStatus: { in: [...COUNTED_STALL_STATUSES] } }, _count: { _all: true } }),
  ]);
  for (const group of [...orders, ...stalls]) {
    if (group.promoCodeId) counts.set(group.promoCodeId, (counts.get(group.promoCodeId) ?? 0) + group._count._all);
  }
  return counts;
}

/** Who is using the code: a visitor buying tickets, or an exhibitor paying for a stall. */
export type PromoBuyer = { kind: "tickets"; userId: string } | { kind: "stalls"; participationId: string };

/**
 * Checks a code for one buyer and one subtotal. Call inside the checkout
 * transaction. A code with a usage limit is serialised on a lock of its own,
 * so a visitor and an exhibitor cannot both take its last use; the ticket
 * checkout also holds the Event row lock, which keeps one visitor to one use.
 * Pass lock: false only for a quote that writes nothing.
 */
export async function resolvePromoCode(
  tx: Prisma.TransactionClient,
  args: { eventId: string; code: string; subtotal: number; now: Date; lock?: boolean } & ({ userId: string; buyer?: undefined } | { buyer: PromoBuyer; userId?: undefined }),
): Promise<{ promo: EventPromoCode; discountAmount: number }> {
  const buyer: PromoBuyer = args.buyer ?? { kind: "tickets", userId: args.userId! };
  const promo = await tx.eventPromoCode.findUnique({ where: { eventId_code: { eventId: args.eventId, code: normalizePromoCode(args.code) } } });
  if (!promo) throw new PromoCodeError("PROMO_NOT_FOUND");
  if (buyer.kind === "tickets" && promo.appliesTo === "STALLS") throw new PromoCodeError("PROMO_NOT_FOR_TICKETS");
  if (buyer.kind === "stalls" && promo.appliesTo === "TICKETS") throw new PromoCodeError("PROMO_NOT_FOR_STALLS");
  if (!promo.active) throw new PromoCodeError("PROMO_INACTIVE");
  if (promo.startsAt && promo.startsAt > args.now) throw new PromoCodeError("PROMO_NOT_STARTED");
  if (promo.expiresAt && promo.expiresAt <= args.now) throw new PromoCodeError("PROMO_EXPIRED");
  if (args.subtotal <= 0) throw new PromoCodeError("PROMO_NOTHING_TO_DISCOUNT");

  if (promo.maxRedemptions !== null) {
    if (args.lock !== false) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`event-promo-code:${promo.id}`}, 0))`;
    }
    if ((await countPromoRedemptions(tx, promo.id)) >= promo.maxRedemptions) throw new PromoCodeError("PROMO_EXHAUSTED");
  }
  const usedByBuyer = buyer.kind === "tickets"
    ? await tx.eventTicketOrder.count({ where: { promoCodeId: promo.id, userId: buyer.userId, status: { in: [...COUNTED_ORDER_STATUSES] } } })
    : await tx.stallBooking.count({ where: { promoCodeId: promo.id, exhibitionExhibitorId: buyer.participationId, paymentStatus: { in: [...COUNTED_STALL_STATUSES] } } });
  if (usedByBuyer > 0) throw new PromoCodeError("PROMO_ALREADY_USED");

  const discountAmount = computePromoDiscount(promo, args.subtotal);
  // Stall payments always go through the gateway, so a code may lower one but never zero it.
  if (buyer.kind === "stalls" && discountAmount >= args.subtotal) throw new PromoCodeError("PROMO_STALL_NOT_FREE");
  return { promo, discountAmount };
}
