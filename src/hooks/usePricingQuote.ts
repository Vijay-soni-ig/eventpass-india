import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface PricingBreakdown {
  baseAmount: number;
  platformFeeAmount: number;
  gatewayFeeAmount: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  organizerAmount: number;
  platformRevenueAmount: number;
  pricingVersionId: string;
  feePaidBy: "organizer" | "attendee" | "split";
  /** "buyer" = the payment processing fee (gatewayFeeAmount) is added to the total as its own line. */
  processingFeePaidBy: "organizer" | "buyer";
}

/** Which of the Event's fee settings applies: visitor tickets or exhibitor stalls. */
export interface PricingQuoteContext {
  eventId: string | null | undefined;
  kind: "ticket" | "stall";
  /** A group discount the page worked out; the server prices the fees and tax on the discounted amount. */
  discountAmount?: number;
}

/**
 * Informational only — mirrors the server's authoritative pricing engine
 * (server/src/lib/pricingEngine.ts) purely so the UI can display an accurate
 * total BEFORE a booking is created. The actual booking/payment-creation
 * call always recalculates independently server-side; this quote is never
 * sent back as, or trusted to become, the charged amount. See
 * docs/PHASE_19A_COMMERCIAL_FOUNDATION_REPORT.md.
 */
export function usePricingQuote(baseAmount: number, context?: PricingQuoteContext) {
  const eventId = context?.eventId ?? null;
  const kind = context?.kind ?? null;
  const discountAmount = context?.discountAmount ?? 0;
  return useQuery({
    queryKey: ["pricing-quote", baseAmount, eventId, kind, discountAmount],
    queryFn: () => {
      const params = new URLSearchParams({ baseAmount: String(baseAmount) });
      if (eventId && kind) {
        params.set("eventId", eventId);
        params.set("kind", kind);
      }
      if (discountAmount > 0) params.set("discountAmount", String(discountAmount));
      return api.get<{ breakdown: PricingBreakdown }>(`/api/pricing/quote?${params.toString()}`).then((r) => r.breakdown);
    },
    // With a context, wait until the event is known so the first total shown is the right one.
    enabled: Number.isFinite(baseAmount) && baseAmount >= 0 && (!context || Boolean(eventId)),
    retry: 1,
    retryDelay: 500,
  });
}
