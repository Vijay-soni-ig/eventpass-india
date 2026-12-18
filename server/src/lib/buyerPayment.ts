import type { Payment } from "@prisma/client";

/**
 * Payment fields a buyer must not see: the organizer's net share, the
 * platform's revenue, the raw gateway response and internal account ids.
 * Server code still reads them; only responses to the buyer are trimmed.
 */
export const BUYER_HIDDEN_PAYMENT_FIELDS = ["metadata", "organizerAmount", "platformRevenueAmount", "paymentAccountId", "pricingVersionId"] as const satisfies readonly (keyof Payment)[];
type Hidden = (typeof BUYER_HIDDEN_PAYMENT_FIELDS)[number];

export function buyerPayment<P extends Payment>(payment: P): Omit<P, Hidden>;
export function buyerPayment<P extends Payment>(payment: P | null | undefined): Omit<P, Hidden> | null;
export function buyerPayment<P extends Payment>(payment: P | null | undefined): Omit<P, Hidden> | null {
  if (!payment) return null;
  const visible: Partial<P> = { ...payment };
  for (const field of BUYER_HIDDEN_PAYMENT_FIELDS) delete visible[field];
  return visible as Omit<P, Hidden>;
}

/** An order or booking with its payment trimmed for the buyer. Rows without a loaded payment pass through. */
export function buyerOrder<T extends { payment: Payment | null }>(order: T): Omit<T, "payment"> & { payment: Omit<Payment, Hidden> | null };
export function buyerOrder<T extends { payment?: Payment | null }>(order: T | null): (Omit<T, "payment"> & { payment?: Omit<Payment, Hidden> | null }) | null;
export function buyerOrder<T extends { payment?: Payment | null }>(order: T | null) {
  if (!order || !("payment" in order)) return order;
  return { ...order, payment: buyerPayment(order.payment) };
}
