import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { DEFAULT_SEAT_LAYOUT, type MapSeat, type SeatLayout } from "@/lib/seatMap";

export const seatMapKey = (eventId: string) => ["public-event-seats", eventId];

export function usePublicSeats(eventId: string | undefined) {
  return useQuery({
    queryKey: seatMapKey(eventId ?? ""),
    queryFn: () => api.get<{ seats: MapSeat[]; layout?: Partial<SeatLayout> }>(`/api/public/events/${eventId}/seats`).then((r) => ({ seats: r.seats, layout: { ...DEFAULT_SEAT_LAYOUT, ...r.layout } })),
    enabled: !!eventId,
    // Seats are taken by other visitors while this one is choosing.
    refetchInterval: 20_000,
  });
}
