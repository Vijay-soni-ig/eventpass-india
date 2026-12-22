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
  exhibitorBusinessId: string;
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

/** The browser names the business and the pack; the server decides the price. */
export function useBuyFeaturedExhibitor() {
  return useMutation({
    mutationFn: (input: { businessId: string; packId: FeaturedExhibitorPack["id"] }) => api.post<FeaturedExhibitorCheckout>("/api/exhibitor/featured", input),
  });
}

export function useCancelFeaturedExhibitorAttempt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/exhibitor/featured/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

/** What the server says about a listing after its payment, instead of guessing from the payment itself. */
export async function featuredExhibitorStatus(queryClient: ReturnType<typeof useQueryClient>, listingId: string): Promise<FeaturedExhibitorListing["status"] | undefined> {
  await refreshFeaturedExhibitor(queryClient);
  return queryClient.getQueryData<FeaturedExhibitorOverview>(KEY)?.listings.find((l) => l.id === listingId)?.status;
}

export function refreshFeaturedExhibitor(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries({ queryKey: KEY });
}
