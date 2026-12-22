import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";

export interface FeaturedExhibitorPack {
  id: "month" | "quarter" | "half";
  days: number;
  amount: number;
  label: string;
}

export interface FeaturedExhibitorListing {
  id: string;
  status: "AWAITING_PAYMENT" | "ACTIVE" | "EXPIRED" | "REFUNDED";
  days: number;
  amount: number;
  startsAt: string | null;
  endsAt: string | null;
  payBy: string | null;
  createdAt: string;
}

export interface FeaturedExhibitorOverview {
  packs: FeaturedExhibitorPack[];
  listings: FeaturedExhibitorListing[];
  canPay: boolean;
}

export interface FeaturedExhibitorCheckout {
  listingId: string;
  payment: Payment;
  order: PaymentOrder;
}

const KEY = ["exhibitor", "featured"] as const;

export function useFeaturedExhibitor() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<FeaturedExhibitorOverview>("/api/exhibitor/featured"), staleTime: 30_000 });
}

/** The browser names the pack; the server decides the price. */
export function useBuyFeaturedExhibitor() {
  return useMutation({ mutationFn: (packId: FeaturedExhibitorPack["id"]) => api.post<FeaturedExhibitorCheckout>("/api/exhibitor/featured", { packId }) });
}

export function useCancelFeaturedExhibitorAttempt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/exhibitor/featured/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function refreshFeaturedExhibitor(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries({ queryKey: KEY });
}
