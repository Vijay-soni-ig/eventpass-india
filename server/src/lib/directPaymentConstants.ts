/**
 * Provider name of a payment the buyer made straight to the organizer (UPI or
 * bank) and the organizer confirmed. No gateway ever saw this money. Kept in
 * its own module so low-level payment code can check it without import cycles.
 */
export const DIRECT_PAYMENT_PROVIDER = "organizer_direct";
