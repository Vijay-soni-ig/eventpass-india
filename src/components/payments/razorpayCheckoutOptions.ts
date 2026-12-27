export interface RazorpayCheckoutInput {
  publicKey: string;
  providerOrderId: string;
  amount: number | string;
  currency: string;
  onPaid: (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => void | Promise<void>;
  /** The customer closed the payment window, or the attempt failed. Not called after a payment. */
  onClosed?: () => void;
}

/**
 * Options for Razorpay's checkout widget.
 *
 * `retry.enabled: false` is deliberate. By default the widget lets a customer retry a failed attempt on the SAME
 * Razorpay order. Each attempt has its own payment id, but our Payment row is bound to one provider payment id and
 * a `payment.failed` webhook marks it failed (and releases the booking/reservation). A later capture on that order
 * would then carry a different payment id, so the success path could not be applied cleanly. With retry off, a
 * failed attempt closes the widget and the customer restarts through the server's normal retry flow, which opens a
 * fresh order per attempt.
 */
export function buildRazorpayCheckoutOptions(input: RazorpayCheckoutInput) {
  return {
    key: input.publicKey,
    amount: Math.round(Number(input.amount) * 100),
    currency: input.currency,
    order_id: input.providerOrderId,
    retry: { enabled: false },
    handler: input.onPaid,
    ...(input.onClosed ? { modal: { ondismiss: input.onClosed } } : {}),
  };
}
