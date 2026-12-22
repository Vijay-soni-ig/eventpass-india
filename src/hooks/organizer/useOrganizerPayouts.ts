import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type PayoutStatus = "REQUESTED" | "PROCESSING" | "PAID" | "REJECTED" | "CANCELLED";

export interface PayoutRow {
  id: string;
  amount: number;
  status: PayoutStatus;
  destination: { accountHolderName: string; accountNumberMasked: string; ifsc: string; bankName: string | null };
  requestedAt: string;
  processedAt: string | null;
  bankReference: string | null;
  rejectionReason: string | null;
  automatic?: boolean;
  /** ExhibitTix has started the bank transfer, so it can no longer be cancelled. */
  beingPaid?: boolean;
}

export interface OrganizerPayoutState {
  organizer: { id: string; name: string; kycVerified?: boolean };
  canManage: boolean;
  mode: "OWN_GATEWAY" | "PLATFORM_MANAGED";
  autoPayoutEnabled: boolean;
  bankAccount: { verified?: boolean; accountHolderName: string; accountNumberMasked: string; ifsc: string; bankName: string | null; updatedAt: string } | null;
  balance: { available: number; pending: number; nextReleaseAt: string | null; paidOut: number; requested: number; disputeHold?: number };
  payouts: PayoutRow[];
}

export interface OrganizerPayoutsResponse {
  managedPaymentsEnabled: boolean;
  holdDays: number;
  minimumPayoutAmount: number;
  organizers: OrganizerPayoutState[];
}

export const PAYOUTS_QUERY_KEY = ["organizer-payouts"];

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
export const formatRupees = (amount: number) => rupees.format(amount);

export function useOrganizerPayouts() {
  return useQuery({
    queryKey: PAYOUTS_QUERY_KEY,
    queryFn: () => api.get<OrganizerPayoutsResponse>("/api/organizer/payouts"),
    retry: false,
  });
}

/** Every change refreshes the payouts and the payment-option cards, which read the same organizer's payment setup. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: PAYOUTS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["organizer-payment-account"] });
  };
}

export function useSetCollectionMode() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ organizerId, mode }: { organizerId: string; mode: OrganizerPayoutState["mode"] }) =>
      api.put(`/api/organizer/payouts/${organizerId}/mode`, { mode }),
    onSuccess: refresh,
  });
}

export function useSetAutoPayout() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ organizerId, enabled }: { organizerId: string; enabled: boolean }) =>
      api.put(`/api/organizer/payouts/${organizerId}/auto-payout`, { enabled }),
    onSuccess: refresh,
  });
}

export function useSaveBankAccount() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ organizerId, ...body }: { organizerId: string; accountHolderName: string; accountNumber: string; ifsc: string; bankName?: string }) =>
      api.put(`/api/organizer/payouts/${organizerId}/bank-account`, body),
    onSuccess: refresh,
  });
}

export function useRequestPayout() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ organizerId, amount }: { organizerId: string; amount: number }) =>
      api.post(`/api/organizer/payouts/${organizerId}/request`, { amount }),
    onSuccess: refresh,
  });
}

export function useCancelPayout() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ organizerId, payoutId }: { organizerId: string; payoutId: string }) =>
      api.post(`/api/organizer/payouts/${organizerId}/${payoutId}/cancel`),
    onSuccess: refresh,
  });
}
