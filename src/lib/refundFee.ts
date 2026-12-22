const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

/**
 * What to tell an organizer before they refund a payment ExhibitTix collected for them: the gateway keeps its fee and
 * it comes off their balance. Null when that does not apply (their own Razorpay account, direct UPI, no fee).
 */
export function refundFeeNote(payment: { amount: string | number; gatewayFeeAmount?: string | number; collectedForOrganizerId?: string | null }): string | null {
  const fee = Number(payment.gatewayFeeAmount ?? 0);
  if (!payment.collectedForOrganizerId || !(fee > 0)) return null;
  return `Razorpay does not return its payment fee on refunds. For a full refund of this payment, ${rupees.format(fee)} comes off your ExhibitTix balance as well as your share of the sale. A part refund takes the same part of the fee.`;
}
