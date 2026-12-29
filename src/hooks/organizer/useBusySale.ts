import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

interface LineNow { waiting: number; choosing: number; places: number }
export interface BusySaleSettings {
  ticketLineEnabled: boolean;
  /** The QR code of a ticket appears this many hours before the event; null = as soon as it is bought. */
  entryCodeHours: 3 | 24 | null;
  stallBookingOpensAt: string | null;
}
export type BusySale = BusySaleSettings & { tickets: LineNow; stalls: LineNow };

const key = (eventId: string) => ["organizer-busy-sale", eventId];

export function useBusySale(eventId: string) {
  return useQuery({
    queryKey: key(eventId),
    queryFn: () => api.get<BusySale>(`/api/organizer/sale-line/${eventId}`),
    // Live numbers only while there is a line.
    refetchInterval: ({ state }) => (state.data && (state.data.tickets.waiting + state.data.stalls.waiting + state.data.tickets.choosing + state.data.stalls.choosing) > 0 ? 15_000 : false),
  });
}

export function useSaveBusySale(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<BusySaleSettings>) => api.put<BusySaleSettings>(`/api/organizer/sale-line/${eventId}`, input),
    onSuccess: (saved) => queryClient.setQueryData<BusySale>(key(eventId), (current) => (current ? { ...current, ...saved } : current)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key(eventId) }),
  });
}
