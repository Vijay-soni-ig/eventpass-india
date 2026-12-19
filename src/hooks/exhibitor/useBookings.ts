import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { StallBooking } from "@/types/exhibitor";

export function useStallBookings(exhibitionId?: string) {
  return useQuery({
    queryKey: ["stall-bookings", exhibitionId ?? "all"],
    queryFn: () =>
      api
        .get<{ bookings: StallBooking[] }>(`/api/bookings/stalls${exhibitionId ? `?exhibitionId=${exhibitionId}` : ""}`)
        .then((r) => r.bookings),
  });
}

// There is no useCreateStallBooking here anymore — stall bookings are only
// created through the exhibitor participation workflow
// (see hooks/exhibitor/useParticipations.ts: useSelectStall + useInitiatePayment),
// which requires an approved application first. The old direct
// POST /api/bookings/stalls endpoint was removed for the same reason.
