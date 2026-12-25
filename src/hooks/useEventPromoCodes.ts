import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { OrganizerPromoCode } from "@/lib/promoCodeForm";

const key = (eventId: string | undefined) => ["event-promo-codes", eventId];

export function useEventPromoCodes(eventId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: key(eventId),
    queryFn: () => api.get<{ promoCodes: OrganizerPromoCode[] }>("/api/organizer/event-promo-codes?eventId=" + eventId).then((r) => r.promoCodes),
    enabled: !!eventId && enabled,
    retry: false,
  });
}

export function useCreateEventPromoCode(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.post<{ promoCode: OrganizerPromoCode }>("/api/organizer/event-promo-codes", { eventId, ...data }).then((r) => r.promoCode),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(eventId) }),
  });
}

export function useUpdateEventPromoCode(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; active?: boolean }) => api.patch<{ promoCode: OrganizerPromoCode }>("/api/organizer/event-promo-codes/" + id, data).then((r) => r.promoCode),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(eventId) }),
  });
}

export type GroupDiscountTier = { minQuantity: number; percentOff: number };
const groupKey = (eventId: string | undefined) => ["event-group-discounts", eventId];

/** Automatic "N or more tickets, X% off" discounts for one event. */
export function useEventGroupDiscounts(eventId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: groupKey(eventId),
    queryFn: () => api.get<{ tiers: GroupDiscountTier[] }>("/api/organizer/event-promo-codes/group-discounts?eventId=" + eventId).then((r) => r.tiers),
    enabled: !!eventId && enabled,
    retry: false,
  });
}

export function useSaveEventGroupDiscounts(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (tiers: GroupDiscountTier[]) => api.put<{ tiers: GroupDiscountTier[] }>("/api/organizer/event-promo-codes/group-discounts", { eventId, tiers }).then((r) => r.tiers),
    onSuccess: (tiers) => queryClient.setQueryData(groupKey(eventId), tiers),
  });
}
