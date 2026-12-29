import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface ExpoPassPlace {
  eventId: string;
  eventTitle: string;
  startDate: string | null;
  endDate: string | null;
  exhibitorBusinessId: string;
  companyName: string | null;
  stallCodes: string[];
  canManage: boolean;
}
export interface ExpoPassSign { link: string; qrImage: string }
export interface ExpoPassPlaceDetail {
  stampsNeeded: number;
  maxOffers: number;
  sign: ExpoPassSign;
  stamps: number;
  offers: Array<{ id: string; title: string; details: string | null; quantity: number | null; used: number; left: number | null; stopped: boolean }>;
}
type Place = Pick<ExpoPassPlace, "eventId" | "exhibitorBusinessId">;
const ids = ({ eventId, exhibitorBusinessId }: Place) => ({ eventId, exhibitorBusinessId });
const key = (place: Place) => ["exhibitor-expo-pass", place.eventId, place.exhibitorBusinessId];

export function useExpoPassPlaces() {
  return useQuery({ queryKey: ["exhibitor-expo-pass"], queryFn: () => api.get<{ places: ExpoPassPlace[] }>("/api/exhibitor/expo-pass").then((r) => r.places) });
}

export function useExpoPassPlace(place: Place | undefined) {
  return useQuery({
    queryKey: place ? key(place) : ["exhibitor-expo-pass", "none"],
    queryFn: () => api.get<ExpoPassPlaceDetail>(`/api/exhibitor/expo-pass/place?${new URLSearchParams(ids(place!))}`),
    enabled: !!place,
  });
}

export function useAddOffer(place: Place) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { title: string; details: string; quantity: number | null }) => api.post("/api/exhibitor/expo-pass/offers", { ...ids(place), ...input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(place) }),
  });
}

export function useStopOffer(place: Place) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (offerId: string) => api.post(`/api/exhibitor/expo-pass/offers/${offerId}/stop`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(place) }),
  });
}

export function useNewSign(place: Place) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/api/exhibitor/expo-pass/new-sign", ids(place)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(place) }),
  });
}

/** What stall staff see about a scanned visitor's pass; null when the event has none. */
export interface VisitorAtStall {
  stamps: number;
  needed: number;
  unlocked: boolean;
  offers: Array<{ id: string; title: string; details: string | null; left: number | null; used: boolean }>;
}

export function useGiveOffer() {
  return useMutation({
    mutationFn: (input: Place & { offerId: string; ticketId: string }) => api.post<{ expoPass: VisitorAtStall | null }>("/api/exhibitor/expo-pass/redeem", input),
  });
}
