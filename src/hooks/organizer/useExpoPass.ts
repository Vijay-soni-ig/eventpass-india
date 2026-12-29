import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface OrganizerExpoPass {
  /** False while ExhibitTix has the Expo Pass switched off for everybody. */
  available: boolean;
  leadsOn: boolean;
  enabled: boolean;
  stampsNeeded: number | null;
  exhibitors: number;
  visitors: number;
  stamps: number;
  offers: Array<{ id: string; title: string; details: string | null; quantity: number | null; companyName: string | null; used: number; stopped: boolean }>;
}

const key = (eventId: string) => ["organizer-expo-pass", eventId];

export function useOrganizerExpoPass(eventId: string) {
  return useQuery({ queryKey: key(eventId), queryFn: () => api.get<OrganizerExpoPass>(`/api/organizer/expo-pass/${eventId}`) });
}

export function useSaveExpoPass(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { enabled: boolean; stampsNeeded: number }) => api.put(`/api/organizer/expo-pass/${eventId}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(eventId) }),
  });
}

export function useTakeDownOffer(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (offerId: string) => api.post(`/api/organizer/expo-pass/${eventId}/offers/${offerId}/stop`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(eventId) }),
  });
}
