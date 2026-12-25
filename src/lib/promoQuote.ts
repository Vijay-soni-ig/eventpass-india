export interface PromoQuote {
  currency: string;
  subtotal: number;
  discountAmount: number;
  processingFee: number;
  totalAmount: number;
  promoCode: string | null;
  /** The group tier that applied instead of a code. */
  groupDiscount?: { minQuantity: number; percentOff: number } | null;
  /** The code was valid, but the group discount saves more, so the code is not used. */
  promoSkipped?: boolean;
}

/** Identifies the basket and payment method a quote was made for, so a stale quote is never used. */
export function promoQuoteKey(lines: Array<{ eventTicketTypeId: string; quantity: number }>, paymentMethod: "gateway" | "direct"): string {
  const sorted = [...lines].sort((a, b) => (a.eventTicketTypeId < b.eventTicketTypeId ? -1 : 1));
  return JSON.stringify([sorted.map((line) => [line.eventTicketTypeId, line.quantity]), paymentMethod]);
}

/** Reads the server's reason from a rejected promo code. */
export function promoErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "This promo code could not be applied";
}
