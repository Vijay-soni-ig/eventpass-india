import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { DEFAULT_SEAT_LAYOUT, withSeatStates, type MapSeat, type SeatLayout } from "@/lib/seatMap";

/** `group` is the link of a booking with friends: the seats kept for it are free on its own map. */
export const seatMapKey = (eventId: string, group?: string) => ["public-event-seats", eventId, ...(group ? [group] : [])];
const groupQuery = (group?: string) => (group ? `?group=${encodeURIComponent(group)}` : "");

interface PublicSeats { version?: string; seats: MapSeat[]; layout: SeatLayout }

export function usePublicSeats(eventId: string | undefined, group?: string) {
  return useQuery({
    queryKey: seatMapKey(eventId ?? "", group),
    queryFn: () => api.get<{ version?: string; seats: MapSeat[]; layout?: Partial<SeatLayout> }>(`/api/public/events/${eventId}/seats${groupQuery(group)}`)
      .then((r): PublicSeats => ({ version: r.version, seats: r.seats, layout: { ...DEFAULT_SEAT_LAYOUT, ...r.layout } })),
    enabled: !!eventId,
    // Seats are taken by other visitors. While someone is choosing, useLiveSeats asks for the changes far more often.
    refetchInterval: 60_000,
  });
}

/** How often a buyer who is choosing seats hears what others took. */
export const LIVE_SEATS_MS = 4000;

/** Keeps the map of usePublicSeats fresh within seconds, by asking only which seats are free. */
export function useLiveSeats(eventId: string | undefined, enabled: boolean, group?: string) {
  const queryClient = useQueryClient();
  useQuery({
    queryKey: ["public-event-seat-state", eventId ?? "", group ?? ""],
    queryFn: async () => {
      const key = seatMapKey(eventId!, group);
      const mapFrom = queryClient.getQueryState(key)?.dataUpdatedAt;
      const live = await api.get<{ version: string; states: string }>(`/api/public/events/${eventId}/seats/state${groupQuery(group)}`);
      const known = queryClient.getQueryData<PublicSeats>(key);
      // A map that came while this answer was on its way is as new or newer; the next answer is seconds away.
      if (!known || queryClient.getQueryState(key)?.dataUpdatedAt !== mapFrom) return live;
      // The organizer changed the hall itself.
      if (known.version !== live.version || known.seats.length !== live.states.length) await queryClient.invalidateQueries({ queryKey: key, exact: true });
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
