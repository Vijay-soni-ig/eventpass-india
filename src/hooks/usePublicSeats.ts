import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { DEFAULT_SEAT_LAYOUT, withSeatStates, type MapSeat, type SeatLayout } from "@/lib/seatMap";

export const seatMapKey = (eventId: string) => ["public-event-seats", eventId];

interface PublicSeats { version?: string; seats: MapSeat[]; layout: SeatLayout }

export function usePublicSeats(eventId: string | undefined) {
  return useQuery({
    queryKey: seatMapKey(eventId ?? ""),
    queryFn: () => api.get<{ version?: string; seats: MapSeat[]; layout?: Partial<SeatLayout> }>(`/api/public/events/${eventId}/seats`)
      .then((r): PublicSeats => ({ version: r.version, seats: r.seats, layout: { ...DEFAULT_SEAT_LAYOUT, ...r.layout } })),
    enabled: !!eventId,
    // Seats are taken by other visitors. While someone is choosing, useLiveSeats asks for the changes far more often.
    refetchInterval: 60_000,
  });
}

/** How often a buyer who is choosing seats hears what others took. */
export const LIVE_SEATS_MS = 4000;

/** Keeps the map of usePublicSeats fresh within seconds, by asking only which seats are free. */
export function useLiveSeats(eventId: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  useQuery({
    queryKey: ["public-event-seat-state", eventId ?? ""],
    queryFn: async () => {
      const key = seatMapKey(eventId!);
      const mapFrom = queryClient.getQueryState(key)?.dataUpdatedAt;
      const live = await api.get<{ version: string; states: string }>(`/api/public/events/${eventId}/seats/state`);
      const known = queryClient.getQueryData<PublicSeats>(key);
      // A map that came while this answer was on its way is as new or newer; the next answer is seconds away.
      if (!known || queryClient.getQueryState(key)?.dataUpdatedAt !== mapFrom) return live;
      // The organizer changed the hall itself.
      if (known.version !== live.version || known.seats.length !== live.states.length) await queryClient.invalidateQueries({ queryKey: key });
      else queryClient.setQueryData<PublicSeats>(key, { ...known, seats: withSeatStates(known.seats, live.states) });
      return live;
    },
    enabled: enabled && !!eventId,
    refetchInterval: LIVE_SEATS_MS,
    refetchOnWindowFocus: "always",
    retry: false,
    gcTime: 0,
  });
}
