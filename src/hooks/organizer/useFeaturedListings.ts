import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";

export type FeaturedStatus = "AWAITING_PAYMENT" | "ACTIVE" | "EXPIRED" | "REFUNDED";

export interface FeaturedPack {
  id: "week" | "fortnight" | "month";
  days: number;
  amount: number;
  label: string;
}

export interface FeaturedListing {
  id: string;
  eventId: string;
  eventTitle: string;
  status: FeaturedStatus;
  days: number;
  amount: number;
  currency: string;
  startsAt: string | null;
  endsAt: string | null;
  payBy: string | null;
  paidAt: string | null;
  createdAt: string;
  canPay: boolean;
}

export interface FeaturedOverview {
  packs: FeaturedPack[];
  events: Array<{ id: string; title: string; startDate: string | null; endDate: string | null }>;
  listings: FeaturedListing[];
  canPay: boolean;
}

export interface FeaturedCheckout {
  listingId: string;
  payment: Payment;
  order: PaymentOrder;
}

const KEY = ["organizer", "featured"] as const;

export function useFeaturedOverview() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<FeaturedOverview>("/api/organizer/featured"), staleTime: 30_000 });
}

/** Starts (or resumes) the payment. The browser names the event and the pack; the server decides the price. */
export function useBuyFeatured() {
  return useMutation({
    mutationFn: (input: { eventId: string; packId: FeaturedPack["id"] }) => api.post<FeaturedCheckout>("/api/organizer/featured", input),
  });
}

export function useCancelFeaturedAttempt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/organizer/featured/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

/** What the server says about a listing after its payment, instead of guessing from the payment itself. */
export async function featuredListingStatus(queryClient: ReturnType<typeof useQueryClient>, listingId: string): Promise<FeaturedStatus | undefined> {
  await refreshFeatured(queryClient);
  return queryClient.getQueryData<FeaturedOverview>(KEY)?.listings.find((l) => l.id === listingId)?.status;
}

export function refreshFeatured(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries({ queryKey: KEY });
}
