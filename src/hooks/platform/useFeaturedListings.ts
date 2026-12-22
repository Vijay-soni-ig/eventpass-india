import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type FeaturedListingFilter = "all" | "active" | "awaiting_payment" | "not_started" | "ended" | "unpaid" | "refunded";
export type FeaturedKindFilter = "all" | "event" | "exhibitor";

export interface PlatformFeaturedListing {
  id: string;
  kind: "event" | "exhibitor";
  eventId: string | null;
  organizerId: string | null;
  exhibitorBusinessId: string | null;
  eventTitle: string | null;
  /** The organizer, or the exhibitor's company name. */
  organizerName: string | null;
  status: "AWAITING_PAYMENT" | "ACTIVE" | "EXPIRED" | "REFUNDED";
  days: number;
  amount: number;
  startsAt: string | null;
  endsAt: string | null;
  payBy: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  showing: boolean;
  refundInProgress: boolean;
  lastRefundFailed: boolean;
  canRefund: boolean;
}

export interface PlatformFeaturedList {
  listings: PlatformFeaturedListing[];
  total: number;
  page: number;
  pageSize: number;
  showing: number;
  /** Paid but never started, with the money not yet returned. */
  unstarted: number;
  collected: number;
}

const KEY = "platform-featured-listings";

export function usePlatformFeaturedListings(params: { status: FeaturedListingFilter; kind: FeaturedKindFilter; page: number }) {
  return useQuery({
    queryKey: [KEY, params],
    queryFn: () => api.get<PlatformFeaturedList>(`/api/platform/featured-listings?status=${params.status}&kind=${params.kind}&page=${params.page}`),
    placeholderData: (previous) => previous,
  });
}

export type FeaturedRefundReason = "CUSTOMER_REQUEST" | "DUPLICATE_PAYMENT" | "ADMINISTRATIVE" | "OTHER";

export function useRefundFeaturedListing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; reason: FeaturedRefundReason; reasonNote: string; idempotencyKey: string }) =>
      api.post<{ refund: { id: string; status: string }; paymentStatus: string }>(`/api/platform/featured-listings/${id}/refund`, body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}
