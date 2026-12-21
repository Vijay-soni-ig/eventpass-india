import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface MoneyDispute {
  id: string;
  paymentId: string;
  status: string;
  phase: string | null;
  reasonCode: string | null;
  respondBy: string | null;
  createdAt: string;
  amount: number;
  currency: string;
  title: string;
  organizerId: string | null;
  organizerName: string | null;
  overdue: boolean;
}

export interface MoneyStuckPayment { id: string; createdAt: string; amount: number }

export interface MoneyFinding {
  code: string;
  severity: "CRITICAL" | "WARNING";
  paymentId: string | null;
  orderId: string | null;
  message: string;
}

export interface MoneyRefundRequest {
  id: string;
  kind: string;
  reason: string;
  createdAt: string;
  ageDays: number;
  waitingTooLong: boolean;
  requesterName: string | null;
  requesterEmail: string;
  paymentId: string;
  amount: number;
  currency: string;
  title: string;
  organizerId: string;
  organizerName: string | null;
  organizerSuspended: boolean;
}

export interface MoneyIssues {
  disputes: MoneyDispute[];
  stuckPayments: MoneyStuckPayment[];
  reconciliation: { critical: number; warning: number; healthy: boolean; scannedPayments: number; findings: MoneyFinding[]; truncated: boolean };
  refundRequests: MoneyRefundRequest[];
}

const KEY = ["platform-money-issues"];

export function usePlatformMoneyIssues() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<MoneyIssues>("/api/platform/money/issues") });
}

export function useDecideRefundRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; decision: "APPROVE" | "DECLINE"; note: string }) =>
      api.post<{ status: string }>(`/api/platform/money/refund-requests/${id}/decision`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useAdminRefundPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ paymentId, ...body }: { paymentId: string; amount?: number; reasonNote: string; idempotencyKey: string; eventTicketId?: string }) =>
      api.post<{ refund: { id: string; status: string } }>(`/api/platform/money/payments/${paymentId}/refund`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: KEY });
      queryClient.invalidateQueries({ queryKey: ["platform-payments"] });
    },
  });
}

export interface PaymentTicket { id: string; attendeeName: string; status: string; seatLabel: string | null; typeName: string }

export function usePaymentTickets(paymentId: string) {
  return useQuery({
    queryKey: [...KEY, "payment-tickets", paymentId],
    queryFn: () => api.get<{ tickets: PaymentTicket[] }>(`/api/platform/money/payments/${paymentId}/tickets`).then((r) => r.tickets),
  });
}
