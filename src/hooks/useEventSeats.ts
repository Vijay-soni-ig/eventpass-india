import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { MapSeat } from "@/lib/seatMap";

const seatsKey = (ticketTypeId: string) => ["event-seats", "organizer", ticketTypeId];

/** The seats of one ticket type as the organizer sees them (sold and held seats look "taken"). */
export function useTicketTypeSeats(ticketTypeId: string, enabled = true) {
  return useQuery({
    queryKey: seatsKey(ticketTypeId),
    queryFn: () => api.get<{ seats: MapSeat[] }>(`/api/organizer/event-tickets/${ticketTypeId}/seats`).then((r) => r.seats),
    enabled,
    retry: false,
  });
}

function useSeatMutation<TInput, TResult>(eventId: string, ticketTypeId: string, run: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: seatsKey(ticketTypeId) }),
      queryClient.invalidateQueries({ queryKey: ["event-tickets", "organizer", eventId] }),
    ]),
  });
}

export function useGenerateSeats(eventId: string, ticketTypeId: string) {
  return useSeatMutation(eventId, ticketTypeId, (input: { section: string; rows: Array<{ row: string; count: number }>; accessibleSeatsPerRow?: number }) =>
    api.post<{ created: number; capacity: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/generate`, input));
}

export function useBlockSeats(eventId: string, ticketTypeId: string) {
  return useSeatMutation(eventId, ticketTypeId, (input: { seatIds: string[]; blocked: boolean }) =>
    api.post<{ capacity: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/block`, input));
}

export function useRemoveSeats(eventId: string, ticketTypeId: string) {
  return useSeatMutation(eventId, ticketTypeId, () => api.delete<{ removed: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats`));
}
