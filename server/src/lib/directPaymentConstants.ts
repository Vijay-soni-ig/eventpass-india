/**
 * Provider name of a payment the buyer made straight to the organizer (UPI or
 * bank) and the organizer confirmed. No gateway ever saw this money. Kept in
 * its own module so low-level payment code can check it without import cycles.
 */
export const DIRECT_PAYMENT_PROVIDER = "organizer_direct";

/** Provider name of a payment the organizer's own team took at the counter (cash, card machine, UPI, bank). */
export const COUNTER_PAYMENT_PROVIDER = "organizer_counter";

/** Money the organizer already has. No gateway can send it back: the organizer returns it, and we record that. */
export function isOrganizerHeldMoney(provider: string | null): boolean {
  return provider === DIRECT_PAYMENT_PROVIDER || provider === COUNTER_PAYMENT_PROVIDER;
}
