/** Checkout details for paying the organizer straight from a UPI app (server provider "organizer_direct"). */
export interface DirectCheckout {
  provider: "organizer_direct";
  amount: number;
  currency: string;
  direct: {
    upiId: string;
    payeeName: string;
    instructions: string | null;
    upiUri: string | null;
    qrDataUrl: string | null;
    reference: string;
  };
}

export function isDirectCheckout(checkout: unknown): checkout is DirectCheckout {
  return Boolean(checkout && typeof checkout === "object" && (checkout as { provider?: unknown }).provider === "organizer_direct");
}
