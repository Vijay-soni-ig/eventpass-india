import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { PayoutStatus } from "@/hooks/organizer/useOrganizerPayouts";

export interface PlatformPayoutSettings {
  managedPaymentsEnabled: boolean;
  payoutHoldDays: number;
  minimumPayoutAmount: number;
}

export interface PlatformPayoutRow {
  id: string;
  organizerId: string;
  organizerName: string;
  amount: number;
  status: PayoutStatus;
  destination: { accountHolderName: string; accountNumberMasked: string; ifsc: string; bankName: string | null };
  requestedAt: string;
  processedAt: string | null;
  bankReference: string | null;
  rejectionReason: string | null;
  automatic?: boolean;
  rail?: "MANUAL" | "RAZORPAYX";
  sentToBank?: boolean;
  /** When the full bank details were taken to pay this by hand. */
  bankDetailsSharedAt?: string | null;
  /** Why this waiting request must not be paid now. */
  holdReason?: "SUSPENDED" | "NOT_VERIFIED" | "BALANCE_TAKEN" | null;
}

export interface PlatformBalances {
  organizers: Array<{ organizerId: string; organizerName: string; available: number; pending: number; requested: number }>;
  totals: { available: number; pending: number; requested: number };
}

export interface UncheckedBankAccount {
  organizerId: string;
  organizerName: string;
  accountHolderName: string;
  accountNumberMasked: string;
  ifsc: string;
  bankName: string | null;
  kycVerified: boolean;
  businessType: string | null;
  panLast4: string | null;
  updatedAt: string;
}

const KEY = ["platform-payouts"];

export function usePlatformPayouts(status: PayoutStatus) {
  return useQuery({
    queryKey: [...KEY, "list", status],
    queryFn: () => api.get<{ settings: PlatformPayoutSettings; payouts: PlatformPayoutRow[]; razorpayXAvailable?: boolean }>(`/api/platform/payouts?status=${status}`),
  });
}

export function usePlatformBalances() {
  return useQuery({
    queryKey: [...KEY, "balances"],
    queryFn: () => api.get<PlatformBalances>("/api/platform/payouts/balances"),
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: KEY });
}

export function useMarkPayoutPaid() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, bankReference }: { id: string; bankReference: string }) => api.post(`/api/platform/payouts/${id}/mark-paid`, { bankReference }),
    onSuccess: refresh,
  });
}

export function useRejectPayout() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post(`/api/platform/payouts/${id}/reject`, { reason }),
    onSuccess: refresh,
  });
}

export function useSendPayoutViaRazorpay() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/platform/payouts/${id}/send-razorpay`, {}),
    onSuccess: refresh,
  });
}

export function useCheckPayoutWithRazorpay() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => api.post<{ razorpayStatus: string; outcome: "paid" | "returned" | "ignored" | "still_waiting" }>(`/api/platform/payouts/${id}/check-razorpay`, {}),
    onSuccess: refresh,
  });
}

export function useRunWeeklyPayouts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ created: number; skipped: number; failed: number }>("/api/platform/payouts/run-weekly", {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["platform-payouts"] }),
  });
}

export function useSavePayoutSettings() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (settings: Partial<PlatformPayoutSettings>) => api.put<{ settings: PlatformPayoutSettings }>("/api/platform/payouts/settings", settings),
    onSuccess: refresh,
  });
}

export function fetchPayoutBankDetails(id: string) {
  return api.get<{ destination: { accountHolderName: string; accountNumber: string; ifsc: string; bankName: string | null } }>(`/api/platform/payouts/${id}/details`);
}

export function useUncheckedBankAccounts() {
  return useQuery({
    queryKey: [...KEY, "bank-accounts"],
    queryFn: () => api.get<{ accounts: UncheckedBankAccount[] }>("/api/platform/payouts/bank-accounts"),
  });
}

export function useVerifyBankAccount() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ organizerId, updatedAt }: { organizerId: string; updatedAt: string }) => api.post(`/api/platform/payouts/bank-accounts/${organizerId}/verify`, { updatedAt }),
    // Also after a refusal: the account may have changed since the list was loaded.
    onSettled: refresh,
  });
}
