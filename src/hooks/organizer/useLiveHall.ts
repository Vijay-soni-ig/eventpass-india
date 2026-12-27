import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useUniversalEventTicketCheckIn } from "@/hooks/organizer/useUniversalCheckIn";
import { api, ApiError } from "@/lib/apiClient";
import { withArrival, type HallSeat, type LiveHallState } from "@/lib/liveHall";
import type { SeatLayout } from "@/lib/seatMap";

const URL = "/api/event-ticket-check-ins/hall";
const key = (eventId: string, part: string) => ["live-hall", eventId, part];
export const HALL_POLL_MS = 5000;

export interface LiveHall { event: { id: string; title: string; status: string }; version: string; seats: HallSeat[]; layout: Partial<SeatLayout>; ticketTypes: Array<{ id: string; name: string }> }

export function useLiveHall(eventId: string) {
  return useQuery({ queryKey: key(eventId, "hall"), queryFn: () => api.get<LiveHall>(`${URL}?eventId=${encodeURIComponent(eventId)}`), enabled: Boolean(eventId), refetchOnWindowFocus: false, retry: false });
}

/** Who is in, asked again every few seconds when `live`, until the server says this event has no live hall for you. */
export function useLiveHallState(eventId: string, live = false) {
  return useQuery({ queryKey: key(eventId, "state"), queryFn: () => api.get<LiveHallState>(`${URL}/state?eventId=${encodeURIComponent(eventId)}`), enabled: Boolean(eventId), refetchInterval: (query) => (live && !(query.state.error instanceof ApiError && query.state.error.status < 500 && query.state.error.status !== 429) ? HALL_POLL_MS : false), retry: false });
}

export interface LiveHallSeat { seatId: string; blocked: boolean; ticket: null | { id: string; code: string; attendeeName: string; attendeePhone: string | null; typeName: string; arrived: boolean; lastScanAt: string | null; lastZone: string | null } }

export function useLiveHallSeat(eventId: string, seatId: string | null) {
  return useQuery({ queryKey: key(eventId, `seat-${seatId}`), queryFn: () => api.get<LiveHallSeat>(`${URL}/seat?eventId=${encodeURIComponent(eventId)}&seatId=${seatId}`), enabled: Boolean(seatId), staleTime: 0, gcTime: 0 });
}

/** Lets in the person of a seat, like the scanner does; the seat fills up at once. */
export function useLetIn(eventId: string, seats: HallSeat[]) {
  const queryClient = useQueryClient();
  const checkIn = useUniversalEventTicketCheckIn();
  return useMutation({
    mutationFn: ({ ticketId, zone }: { ticketId: string; seatId: string; zone?: string }) => checkIn.mutateAsync({ ticketId, eventId, ...(zone ? { zone } : {}) }),
    onSuccess: (_answer, { seatId }) => queryClient.setQueryData<LiveHallState>(key(eventId, "state"), (state) => state && withArrival(state, seats, seatId)),
    onSettled: (_answer, _error, { seatId }) => queryClient.invalidateQueries({ queryKey: key(eventId, `seat-${seatId}`) }),
  });
}
