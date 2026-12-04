import type { PaymentStatus } from "@/types/exhibitor";

/**
 * A booking counts as sold once it is paid, and stays sold when only part of it
 * was refunded. Created, pending, failed, cancelled and fully refunded bookings
 * are not sales: counting them inflated "Tickets sold" and revenue with orders
 * nobody paid for.
 */
export function isSoldBooking(booking: { paymentStatus: PaymentStatus }): boolean {
  return booking.paymentStatus === "paid" || booking.paymentStatus === "partially_refunded";
}

export function soldTotals<T extends { paymentStatus: PaymentStatus; amountPaid?: number | string | null; quantity?: number }>(bookings: T[]) {
  const sold = bookings.filter(isSoldBooking);
  return {
    quantity: sold.reduce((sum, b) => sum + (b.quantity ?? 1), 0),
    revenue: sold.reduce((sum, b) => sum + Number(b.amountPaid || 0), 0),
  };
}
