import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { DEFAULT_SEAT_LAYOUT, type MapSeat, type SeatLayout } from "@/lib/seatMap";

/** A part of a saved hall that was sold as one ticket type. */
export interface HallBand { name: string; price: number; seats: number; sections: string[] }
export interface SavedHall { id: string; name: string; seatCount: number; bands: HallBand[]; updatedAt: string }
/** What a part of the hall is sold as in the new event. A part that is not named is left out. */
export type BandChoice = { band: number; ticketTypeId: string } | { band: number; newTicket: { name: string; price: number } };

const URL = "/api/organizer/saved-halls";
/** The halls belong to the organizer, but are always asked for on behalf of an event. */
const listKey = (eventId: string) => ["saved-halls", eventId];

export function useSavedHalls(eventId: string, enabled = true) {
  return useQuery({ queryKey: listKey(eventId), queryFn: () => api.get<{ halls: SavedHall[] }>(`${URL}?eventId=${eventId}`).then((r) => r.halls ?? []), enabled, retry: false });
}

/** The seats and stage of a saved hall, to look at before using it. A seat's ticket type is the number of its band. */
export function useSavedHallPreview(eventId: string, hall: SavedHall | undefined) {
  return useQuery({
    queryKey: ["saved-hall", hall?.id, hall?.updatedAt],
    queryFn: () => api.get<{ seats: MapSeat[]; layout: Partial<SeatLayout> }>(`${URL}/${hall!.id}?eventId=${eventId}`).then((r) => ({ seats: r.seats, layout: { ...DEFAULT_SEAT_LAYOUT, ...r.layout } })),
    enabled: !!hall,
    retry: false,
  });
}

function useHallMutation<TInput, TResult>(run: (input: TInput) => Promise<TResult>, alsoStale: string[][] = []) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => Promise.all([["saved-halls"], ...alsoStale].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

export const useSaveHallCopy = (eventId: string) =>
  useHallMutation((input: { name: string; replaceId?: string }) => api.post<{ hall: SavedHall }>(URL, { eventId, ...input }));

export const useRenameSavedHall = (eventId: string) =>
  useHallMutation(({ id, name }: { id: string; name: string }) => api.patch<{ hall: SavedHall }>(`${URL}/${id}`, { eventId, name }));

export const useDeleteSavedHall = (eventId: string) =>
  useHallMutation((id: string) => api.delete<void>(`${URL}/${id}?eventId=${eventId}`));

export const useApplySavedHall = (eventId: string) =>
  useHallMutation(({ id, bands }: { id: string; bands: BandChoice[] }) => api.post<{ created: number; newTickets: number }>(`${URL}/${id}/apply`, { eventId, bands }),
    [["event-seats", "organizer-map", eventId], ["event-tickets", "organizer", eventId]]);
