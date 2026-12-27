import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { MapSeat, SeatingPlan, SeatLayout } from "@/lib/seatMap";
import type { SeatImport } from "@/lib/seatReader/review";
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
      layout: { ...DEFAULT_SEAT_LAYOUT, ...r.layout },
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

/** Makes the seats that were read from a plan: all of them or none. */
export function useImportSeats(eventId: string) {
  return useSeatMutation(eventId, (body: Omit<SeatImport, "plan">) => api.post<{ created: number }>("/api/organizer/event-tickets/seats/import", { eventId, ...body }));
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

export interface ShiftSectionInput {
  ticketTypeId: string;
  section: string;
  dx?: number;
  dy?: number;
  /** Degrees clockwise. */
  rotate?: number;
  /** 1.05 is a twentieth larger. */
  scale?: number;
}

export function useShiftSection(eventId: string) {
  return useSeatMutation(eventId, ({ ticketTypeId, ...body }: ShiftSectionInput) =>
    api.post<{ moved: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/shift`, body));
}

export type SaveHallInput = Partial<Omit<SeatLayout, "plan" | "photos">> & { plan?: Partial<Pick<SeatingPlan, "x" | "y" | "width" | "opacity">> };

/** Saves only the parts given, so two people working on one hall keep each other's changes. */
export function useSaveHall(eventId: string) {
  return useSeatMutation(eventId, (changes: SaveHallInput) =>
    api.put<{ layout: SeatLayout }>("/api/organizer/event-tickets/seat-layout", { eventId, ...changes }));
}

export function useLimitedView(eventId: string) {
  return useSeatMutation(eventId, ({ ticketTypeId, ...body }: { ticketTypeId: string; seatIds: string[]; limitedView: boolean }) =>
    api.post<{ updated: number }>(`/api/organizer/event-tickets/${ticketTypeId}/seats/limited-view`, body));
}

export function useUploadSeatingPlan(eventId: string) {
  return useSeatMutation(eventId, ({ file, aspect }: { file: File; aspect: number }) => {
    const body = new FormData();
    body.append("aspect", String(aspect));
    body.append("plan", file);
    return api.post<{ layout: SeatLayout }>(`/api/organizer/event-tickets/seat-plan?eventId=${eventId}`, body);
  });
}

export function useRemoveSeatingPlan(eventId: string) {
  return useSeatMutation(eventId, (_: void) => api.delete<{ layout: SeatLayout }>(`/api/organizer/event-tickets/seat-plan?eventId=${eventId}`));
}

/** A photo of the stage, taken from a section or from one of its rows. */
export function useUploadSeatPhoto(eventId: string) {
  return useSeatMutation(eventId, ({ file, aspect, section, row }: { file: File; aspect: number; section: string; row: string | null }) => {
    const body = new FormData();
    body.append("section", section);
    if (row) body.append("row", row);
    body.append("aspect", String(aspect));
    body.append("photo", file);
    return api.post<{ layout: SeatLayout }>(`/api/organizer/event-tickets/seat-photos?eventId=${eventId}`, body);
  });
}

export function useRemoveSeatPhoto(eventId: string) {
  return useSeatMutation(eventId, (photoId: string) => api.delete<{ layout: SeatLayout }>(`/api/organizer/event-tickets/seat-photos/${photoId}?eventId=${eventId}`));
}
