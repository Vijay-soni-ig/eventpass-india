import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface HomeBanner {
  id: string;
  imageUrl: string;
  alt: string;
  eventId: string;
  title: string;
  /** Paid for by the organizer; the page labels it. */
  sponsored: boolean;
}

export interface HomeOrganizer {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  city: string | null;
  liveEvents: number;
  followers: number;
}

export interface HomePerformer {
  id: string;
  name: string;
  /** "Playback singer", "Speaker"... as the organizer described them. */
  role: string;
  organization: string | null;
  photoUrl: string;
  eventId: string;
  eventTitle: string;
  eventStart: string | null;
}

// A visitor's first view: one quick retry, then show whatever the page can without these sections.
const HOME_QUERY = { retry: 1, retryDelay: 500, staleTime: 60_000 } as const;

/** Homepage slider banners that are live right now, including those aimed only at the visitor's city. */
export function useHomeBanners(city: string | null = null) {
  return useQuery({
    queryKey: ["public-home-banners", city ?? ""],
    queryFn: () => api.get<{ banners: HomeBanner[] }>(`/api/public/home/banners${city ? `?city=${encodeURIComponent(city)}` : ""}`).then((r) => r.banners),
    ...HOME_QUERY,
  });
}

/** Popular organizers and featured performers for the homepage. */
export function useHomeSpotlight() {
  return useQuery({
    queryKey: ["public-home-spotlight"],
    queryFn: () => api.get<{ organizers: HomeOrganizer[]; performers: HomePerformer[] }>("/api/public/home/spotlight"),
    ...HOME_QUERY,
  });
}
