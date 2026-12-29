import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { withReportLimits } from "@/lib/reportPeriod";
import { paymentQuery, type PaymentsPage, type PaymentView } from "@/lib/paymentList";

export type PaymentStatus = "created" | "pending" | "paid" | "failed" | "cancelled" | "refunded" | "partially_refunded";
export type RefundStatus = "REQUESTED" | "PROCESSING" | "SUCCEEDED" | "FAILED";
export type RefundReason = "CUSTOMER_REQUEST" | "EVENT_CANCELLED" | "DUPLICATE_PAYMENT" | "ADMINISTRATIVE" | "OTHER";

export interface OrganizerPayment {
  id: string;
  amount: string | number;
  refundedAmount: string | number;
  currency: string;
  provider: string | null;
  /** The gateway's own payment and order ids, for matching against its records. */
  providerPaymentId?: string | null;
  providerOrderId?: string | null;
  status: PaymentStatus;
  createdAt: string;
  /** The payment fee on this order. */
  gatewayFeeAmount?: string | number;
  /** Set when ExhibitTix collected this payment and owes the organizer their share. */
  collectedForOrganizerId?: string | null;
}

/** What a link to Payments can limit it to. */
export const PAYMENT_LIMITS = ["from", "to", "type"] as const;

/**
 * One page of the organizer's payments — ticket orders, exhibition tickets and
 * stalls together — filtered, counted and totalled on the server. The previous
 * page stays on screen while the next one loads.
 */
export function useOrganizerPaymentsOverview(filters: { event: string; view: PaymentView; search: string; page: number }, limits: URLSearchParams = new URLSearchParams()) {
  const query = withReportLimits(paymentQuery(filters), limits, PAYMENT_LIMITS);
  return useQuery({
    queryKey: ["organizer-payments", "overview", query],
    queryFn: () => api.get<PaymentsPage>(`/api/organizer/payments/overview${query}`),
    placeholderData: keepPreviousData,
  });
}

export interface Refund {
  id: string;
  paymentId: string;
  amount: string | number;
  status: RefundStatus;
  reason: RefundReason;
  reasonNote: string | null;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface RefundTotals {
  originalAmount: number;
  refundedAmount: number;
  pendingAmount: number;
  refundableAmount: number;
}

export function usePaymentDetail(paymentId: string | undefined) {
  return useQuery({
    queryKey: ["organizer-payment-detail", paymentId],
    queryFn: () => api.get<{ payment: OrganizerPayment; totals: RefundTotals; refunds: Refund[] }>(`/api/organizer/payments/${paymentId}`),
    enabled: !!paymentId,
  });
}

/**
 * Requests a refund — full (omit `amount`) or partial. The server always
 * recomputes the refundable amount from the database; `idempotencyKey`
 * (generated once per dialog open, not per click) is what makes an
 * accidental double-submit safe rather than a second real provider refund.
 */
export function useRequestRefund(paymentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { amount?: number; reason: RefundReason; reasonNote?: string; idempotencyKey: string }) =>
      api.post<{ refund: Refund; payment: OrganizerPayment; totals: RefundTotals }>(`/api/organizer/payments/${paymentId}/refund`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["organizer-payment-detail", paymentId] });
      queryClient.invalidateQueries({ queryKey: ["organizer-payments"] });
    },
  });
}

/**
 * Dev/test-only: the mock provider never confirms a refund on its own (see
 * lib/payments/mock.ts) — this simulates the gateway's later confirmation.
 * Returns 403 unless PAYMENT_PROVIDER=mock server-side.
 */
export function useMockCompleteRefund(paymentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ refundId, outcome }: { refundId: string; outcome: "success" | "failure" }) =>
      api.post<{ refund: Refund; payment: OrganizerPayment; totals: RefundTotals }>(
        `/api/organizer/payments/${paymentId}/refunds/${refundId}/mock-complete`,
        { outcome }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["organizer-payment-detail", paymentId] });
      queryClient.invalidateQueries({ queryKey: ["organizer-payments"] });
    },
  });
}
