import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { BannerStatus } from "@/hooks/organizer/usePromotions";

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
  organizer: { id: string; name: string };
  event: { id: string; title: string; status: string; visibility: string; archivedAt: string | null; endDate: string | null };
}

export interface PlatformBannerList {
  banners: PlatformBanner[];
  total: number;
  pending: number;
  live: number;
  maxLive: number;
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
}

export function useReviewBanner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: ReviewBannerInput) => api.patch<{ banner: PlatformBanner }>(`/api/platform/homepage-banners/${id}`, body).then((r) => r.banner),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["platform-homepage-banners"] }),
  });
}
