import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { MapSeat } from "@/lib/seatMap";

export const seatMapKey = (eventId: string) => ["public-event-seats", eventId];

export function usePublicSeats(eventId: string | undefined) {
  return useQuery({
    queryKey: seatMapKey(eventId ?? ""),
    queryFn: () => api.get<{ seats: MapSeat[] }>(`/api/public/events/${eventId}/seats`).then((r) => r.seats),
    enabled: !!eventId,
    // Seats are taken by other visitors while this one is choosing.
    refetchInterval: 20_000,
  });
}
