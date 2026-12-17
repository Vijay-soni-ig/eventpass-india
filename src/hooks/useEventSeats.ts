import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { MapSeat, SeatLayout } from "@/lib/seatMap";
import { DEFAULT_SEAT_LAYOUT } from "@/lib/seatMap";

export interface SeatHolder { seatId: string; ticketId: string; attendeeName: string; ticketCode: string; status: string }
export interface SeatMapTicketType { id: string; name: string; price: number | string; currency: string }
export interface OrganizerSeatMap { seats: MapSeat[]; holders: SeatHolder[]; layout: SeatLayout; ticketTypes: SeatMapTicketType[] }

const seatMapKey = (eventId: string) => ["event-seats", "organizer-map", eventId];

/** Every seat of an event, who holds the taken ones, the stage and the ticket types (price bands). */
export function useOrganizerSeatMap(eventId: string, enabled = true) {
  return useQuery({
    queryKey: seatMapKey(eventId),
    queryFn: () => api.get<Partial<OrganizerSeatMap>>(`/api/organizer/event-tickets/seat-map?eventId=${eventId}`).then((r): OrganizerSeatMap => ({
      seats: r.seats ?? [],
      holders: r.holders ?? [],
      layout: r.layout ?? DEFAULT_SEAT_LAYOUT,
      ticketTypes: r.ticketTypes ?? [],
    })),
    enabled,
    retry: false,
  });
}

function useSeatMutation<TInput, TResult>(eventId: string, run: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: seatMapKey(eventId) }),
      queryClient.invalidateQueries({ queryKey: ["event-tickets", "organizer", eventId] }),
    ]),
  });
}

export interface GenerateSeatsInput {
  ticketTypeId: string;
  section: string;
  rows: Array<{ row: string; count: number }>;
  accessibleSeatsPerRow?: number;
  /** Keep a companion seat beside each wheelchair seat. */
  companionSeats?: boolean;
  layout?: { originX?: number; originY?: number; seatGap?: number; rowGap?: number; curve?: number; aisleAfter?: number[]; aisleWidth?: number };
}

export function useGenerateSeats(eventId: string) {
  return useSeatMutation(eventId, ({ ticketTypeId, ...body }: GenerateSeatsInput) =>
    api.post<{ created: number; capacity: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/generate`, body));
}

export function useBlockSeats(eventId: string) {
  return useSeatMutation(eventId, ({ ticketTypeId, ...body }: { ticketTypeId: string; seatIds: string[]; blocked: boolean }) =>
    api.post<{ capacity: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/block`, body));
}

export function useRemoveSeats(eventId: string) {
  return useSeatMutation(eventId, (ticketTypeId: string) => api.delete<{ removed: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats`));
}

export function useMoveTicketSeat(eventId: string) {
  return useSeatMutation(eventId, ({ ticketTypeId, ...body }: { ticketTypeId: string; ticketId: string; seatId: string }) =>
    api.post<{ ticketId: string; seatLabel: string }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/move`, body));
}

export function useShiftSection(eventId: string) {
  return useSeatMutation(eventId, ({ ticketTypeId, ...body }: { ticketTypeId: string; section: string; dx: number; dy: number }) =>
    api.post<{ moved: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/shift`, body));
}

export function useSaveStage(eventId: string) {
  return useSeatMutation(eventId, (layout: SeatLayout) =>
    api.put<{ layout: SeatLayout }>(`/api/organizer/event-tickets/seat-layout`, { eventId, ...layout }));
}
