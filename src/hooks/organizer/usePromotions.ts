import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type BannerStatus = "PENDING" | "APPROVED" | "REJECTED" | "PAUSED" | "WITHDRAWN";

export interface PromotionBanner {
  id: string;
  eventId: string;
  imageUrl: string;
  altText: string | null;
  status: BannerStatus;
  startsAt: string;
  endsAt: string;
  requestNote: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  event: { id: string; title: string };
}

export interface PromotableEvent {
  id: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
}

const KEY = ["organizer-promotions"] as const;

/** The organizer's homepage banner requests and their outcome. */
export function usePromotions() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<{ banners: PromotionBanner[] }>("/api/organizer/promotions").then((r) => r.banners) });
}

/** Events that are public and still on, so a banner can be requested for them. */
export function usePromotableEvents(enabled = true) {
  return useQuery({
    queryKey: [...KEY, "eligible-events"],
    queryFn: () => api.get<{ events: PromotableEvent[] }>("/api/organizer/promotions/eligible-events").then((r) => r.events),
    enabled,
  });
}

export interface RequestBannerInput {
  eventId: string;
  /** YYYY-MM-DD */
  startsOn: string;
  endsOn: string;
  image: File;
  note?: string;
  altText?: string;
}

export function useRequestBanner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ image, note, altText, ...fields }: RequestBannerInput) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      if (note?.trim()) form.set("note", note.trim());
      if (altText?.trim()) form.set("altText", altText.trim());
      form.set("image", image);
      return api.post<{ banner: PromotionBanner }>("/api/organizer/promotions", form).then((r) => r.banner);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useWithdrawBanner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/organizer/promotions/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
