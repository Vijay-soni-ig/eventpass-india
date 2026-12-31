import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { TicketSummary } from "@/types/event";

export interface HomeBanner {
  id: string;
  imageUrl: string;
  alt: string;
  eventId: string;
  title: string;
  /** Paid for by the organizer; the page labels it. */
  sponsored: boolean;
  startDate?: string | null;
  endDate?: string | null;
  venue?: string | null;
  city?: string | null;
  ticketSummary?: TicketSummary | null;
}

export interface HomeTopEvent {
  id: string; title: string; startDate: string | null; endDate: string | null; venue: string | null; city: string | null;
  coverImageUrl: string | null; category: { name: string } | null;
}
export interface HomeBrand { id: string; name: string; logoUrl: string | null; line: string | null; place: string | null; event: { id: string; title: string } }
export interface HomeReview {
  id: string; rating: number; comment: string; name: string | null;
  event: { id: string; title: string; coverImageUrl: string | null; category: string | null };
  next: { id: string; startDate: string } | null;
}
export interface HomeReviews { average: number; count: number; bars: Array<{ stars: number; percent: number }>; quotes: HomeReview[] }
/** What GET /api/public/home/sections counts. A section without enough real content comes back empty. */
export interface HomeSections {
  categories: Array<{ id: string; name: string; slug: string; count: number }>;
  days: { city: string | null; items: Array<{ date: string; count: number }> };
  top: { city: string | null; events: HomeTopEvent[] };
  brands: HomeBrand[];
  reviews: HomeReviews | null;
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

/** The counted sections of the home page, for the visitor's city where that has enough of its own. */
export function useHomeSections(city: string | null) {
  return useQuery({
    queryKey: ["public-home-sections", city ?? ""],
    queryFn: () => api.get<HomeSections>(`/api/public/home/sections${city ? `?city=${encodeURIComponent(city)}` : ""}`),
    placeholderData: (previous) => previous,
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
