import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { BannerStatus, SlotRate } from "@/hooks/organizer/usePromotions";

export interface PlatformBanner {
  id: string;
  organizerId: string;
  eventId: string;
  imageUrl: string;
  altText: string | null;
  status: BannerStatus;
  startsAt: string;
  endsAt: string;
  sortOrder: number;
  requestNote: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  slot: number | null;
  targetCity: string | null;
  days: number | null;
  ratePerDay: number | null;
  amount: number;
  currency: string;
  complimentary: boolean;
  payBy: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  paymentId: string | null;
  payment: { status: string; refundedAmount: number } | null;
  organizer: { id: string; name: string };
  event: { id: string; title: string; status: string; visibility: string; archivedAt: string | null; endDate: string | null };
}

export interface PlatformBannerList {
  banners: PlatformBanner[];
  total: number;
  pending: number;
  awaitingPayment: number;
  live: number;
  maxLive: number;
  /** Banner money collected and not returned. */
  revenue: number;
}

export type BannerFilter = BannerStatus | "ALL";

export function usePlatformBanners(status: BannerFilter) {
  return useQuery({
    queryKey: ["platform-homepage-banners", status],
    queryFn: () => api.get<PlatformBannerList & { page: number; pageSize: number }>(`/api/platform/homepage-banners?status=${status}`),
  });
}

export interface ReviewBannerInput {
  id: string;
  status?: "APPROVED" | "REJECTED" | "PAUSED";
  reviewNote?: string | null;
  startsOn?: string;
  endsOn?: string;
  sortOrder?: number;
  slot?: number;
  city?: string | null;
  /** Waive the fee; needs a note. */
  complimentary?: boolean;
}

export function useReviewBanner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: ReviewBannerInput) => api.patch<{ banner: PlatformBanner }>(`/api/platform/homepage-banners/${id}`, body).then((r) => r.banner),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["platform-homepage-banners"] }),
  });
}

export function useBannerRateCard() {
  return useQuery({
    queryKey: ["platform-homepage-banner-rates"],
    queryFn: () => api.get<{ rates: SlotRate[]; slotCount: number }>("/api/platform/homepage-banners/rates"),
  });
}

export function useSaveBannerRates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (rates: SlotRate[]) => api.put<{ rates: SlotRate[] }>("/api/platform/homepage-banners/rates", { rates }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform-homepage-banner-rates"] }),
  });
}

export function useRefundBanner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reasonNote }: { id: string; reasonNote: string }) =>
      api.post<{ banner: PlatformBanner }>(`/api/platform/homepage-banners/${id}/refund`, { reason: "ADMINISTRATIVE", reasonNote, idempotencyKey: `banner-refund:${id}:${crypto.randomUUID()}` }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["platform-homepage-banners"] }),
  });
}
