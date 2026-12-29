import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface ExhibitorPass {
  token: string;
  /** PNG data URL of the QR code. */
  qrImage: string;
  pass: {
    bookingId: string;
    stallCode: string | null;
    exhibitionName: string;
    businessName: string | null;
    startDate: string | null;
    endDate: string | null;
  };
}

export interface InvoiceParty { name: string; address: string | null; gstin: string | null; pan: string | null }
export interface InvoiceLine { description: string; quantity: number; unitPrice: number; amount: number }
export interface StallInvoice {
  invoiceNumber: string;
  issuedAt: string;
  status: "paid" | "partially_refunded" | "refunded";
  currency: string;
  seller: InvoiceParty;
  buyer: InvoiceParty;
  exhibition: { name: string; venue: string | null; city: string | null; startDate: string | null; endDate: string | null };
  stall: { code: string | null; type: string | null; size: string | null };
  lines: InvoiceLine[];
  subtotal: number;
  platformFee: { amount: number; paidBy: string } | null;
  tax: { percent: number | null; amount: number } | null;
  /** Payment processing fee the exhibitor paid on top; null when the organizer covered it. */
  processingFee?: number | null;
  discount: number;
  total: number;
  refunded: number;
  /** Set when this invoice is one part of a payment plan; `part` 0 is the deposit. */
  plan?: { part: number; parts: number; stallTotal: number; paid: number; left: number } | null;
}

/** Entry pass (QR) for a paid stall booking. 409 until payment is confirmed; 404 for someone else's booking. */
export function useParticipationPass(participationId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["participations", participationId, "pass"],
    queryFn: () => api.get<ExhibitorPass>(`/api/exhibitor/participations/${participationId}/pass`),
    enabled: Boolean(participationId) && enabled,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}

export function useParticipationInvoice(participationId: string | undefined, enabled = true, paymentId?: string | null) {
  return useQuery({
    queryKey: ["participations", participationId, "invoice", paymentId ?? "latest"],
    queryFn: () => api.get<{ invoice: StallInvoice }>(`/api/exhibitor/participations/${participationId}/invoice${paymentId ? `?paymentId=${encodeURIComponent(paymentId)}` : ""}`).then((response) => response.invoice),
    enabled: Boolean(participationId) && enabled,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}
