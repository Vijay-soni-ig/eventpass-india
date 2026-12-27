import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface PlatformEventRow {
  id: string;
  title: string;
  eventType: string;
  status: "DRAFT" | "PUBLISHED" | "PAUSED" | "COMPLETED" | "CANCELLED";
  city: string | null;
  venue: string | null;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  held: boolean;
  holdReason: string | null;
  organizerId: string | null;
  organizerName: string | null;
  organizerSuspended: boolean;
  exhibitionId: string | null;
}

export interface PlatformEventFilters { search?: string; type?: string; status?: string; held?: boolean; page: number }

export function usePlatformEvents(filters: PlatformEventFilters) {
  const params = new URLSearchParams({ page: String(filters.page), pageSize: "25" });
  if (filters.search) params.set("search", filters.search);
  if (filters.type) params.set("type", filters.type);
  if (filters.status) params.set("status", filters.status);
  if (filters.held) params.set("held", "true");
  return useQuery({
    queryKey: ["platform-events", params.toString()],
    queryFn: () => api.get<{ events: PlatformEventRow[]; total: number }>(`/api/platform/events?${params.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export interface CancellationPreview {
  canCancel: boolean;
  alreadyCancelled: boolean;
  refunds: { orders: number; ticketOrders: number; stallBookings: number; totalAmount: number | null };
  notRefunded: { checkedIn: number; free: number; directToOrganizer: number };
  notices: { attendees: number; exhibitors: number; withoutEmail?: number };
}

export function useCancellationPreview(eventId: string | null) {
  return useQuery({
    queryKey: ["platform-event-cancel-preview", eventId],
    queryFn: () => api.get<{ preview: CancellationPreview }>(`/api/platform/events/${eventId}/cancellation/preview`).then((r) => r.preview),
    enabled: !!eventId,
  });
}

export function useEventModeration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, text }: { id: string; action: "hold" | "release" | "cancel"; text: string }) =>
      api.post(`/api/platform/events/${id}/${action}`, action === "release" ? (text ? { note: text } : {}) : { reason: text }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-events"] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["platform-exhibition"] });
    },
  });
}
