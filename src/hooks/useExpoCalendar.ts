import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface ExpoCalendarEntry {
  /** "event" is run on ExhibitTix and can be booked here; "listing" is information only. */
  kind: "event" | "listing";
  id: string;
  path: string;
  name: string;
  startDate: string;
  endDate: string;
  venue: string | null;
  city: string | null;
  category: { name: string; slug: string } | null;
}

export interface ExpoListingPage {
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
  venue: string | null;
  city: string;
  state: string | null;
  organizerName: string | null;
  summary: string | null;
  officialUrl: string;
  sourceUrl: string;
  checkedAt: string;
  category: { name: string; slug: string } | null;
  ended: boolean;
}

export function useExpoCalendar() {
  return useQuery({
    queryKey: ["expo-calendar"],
    queryFn: () => api.get<{ entries: ExpoCalendarEntry[] }>("/api/public/expo-calendar").then((r) => r.entries),
    staleTime: 5 * 60 * 1000,
  });
}

export function useExpoListing(slug: string | undefined) {
  return useQuery({
    queryKey: ["expo-calendar", slug],
    queryFn: () => api.get<{ listing?: ExpoListingPage; movedTo?: string }>(`/api/public/expo-calendar/${encodeURIComponent(slug!)}`),
    enabled: Boolean(slug),
    retry: 1,
  });
}

export interface ExpoClaim { name: string; email: string; phone: string; role: string; message: string; website: string }

export function useClaimExpo(slug: string) {
  return useMutation({ mutationFn: (claim: ExpoClaim) => api.post<{ received: boolean }>(`/api/public/expo-calendar/${encodeURIComponent(slug)}/claim`, claim) });
}
