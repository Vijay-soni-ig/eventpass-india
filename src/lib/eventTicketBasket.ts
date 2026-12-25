import type { PublicEventTicketType } from "@/hooks/usePublicEvents";
import { basketToParam, type Basket } from "@/lib/ticketOrderLines";
import { bestGroupTier, groupDiscountAmount, type GroupDiscountTier } from "@/lib/groupDiscount";

/** "Free" or "₹1,500"; other currencies keep their code. */
export const ticketPrice = (amount: number, currency: string) => amount === 0 ? "Free" : `${currency === "INR" ? "₹" : `${currency} `}${amount.toLocaleString("en-IN")}`;


/** What a basket costs before fees, as the event page shows it. Checkout prices it again on the server. */
export function basketSummary<T extends Pick<PublicEventTicketType, "id" | "price">>(basket: Basket, tickets: T[], tiers: GroupDiscountTier[] | undefined) {
  const lines = tickets.filter((ticket) => (basket[ticket.id] ?? 0) > 0).map((ticket) => ({ ticket, quantity: basket[ticket.id] }));
  const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = lines.reduce((sum, line) => sum + Number(line.ticket.price) * line.quantity, 0);
  const tier = bestGroupTier(tiers, quantity);
  const discount = groupDiscountAmount(tier, subtotal);
  return { lines, quantity, subtotal, tier, discount, total: Math.max(0, subtotal - discount) };
}

/** The checkout link that carries the visitor's choice. */
export const checkoutPath = (eventId: string, basket: Basket) => {
  const param = basketToParam(basket);
  return `/event/${eventId}/tickets${param ? `?tickets=${encodeURIComponent(param)}` : ""}`;
};
