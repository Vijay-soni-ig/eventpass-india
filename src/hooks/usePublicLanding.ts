import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/apiClient";
import type { EventCardData } from "@/components/events/EventListCard";

export interface LandingFacet { name: string; slug: string; count: number }

export interface LandingPageData {
  kind: "city" | "category" | "city-category";
  path: string;
  city: { name: string; slug: string } | null;
  category: { id: string; name: string; slug: string } | null;
  total: number;
  nextEvent: { title: string; startDate: string | null } | null;
  topEvents: EventCardData[];
  categories: LandingFacet[];
  cities: LandingFacet[];
  copy: { title: string; heading: string; description: string; intro: string[]; faqs: Array<{ question: string; answer: string }> };
}

/** A city and/or category landing page. A 404 means nothing is on there: the query resolves to null so the page can say so. */
export function usePublicLanding(city: string | undefined, category: string | undefined) {
  return useQuery({
    queryKey: ["public-landing", city ?? null, category ?? null],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (city) params.set("city", city);
      if (category) params.set("category", category);
      try {
        return (await api.get<{ page: LandingPageData }>(`/api/public/landing?${params.toString()}`)).page;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    staleTime: 2 * 60 * 1000,
    retry: 1,
  });
}

/** The busiest cities and categories with events, for the browse-by links. */
export function usePublicLandingLinks() {
  return useQuery({
    queryKey: ["public-landing-links"],
    queryFn: () => api.get<{ cities: LandingFacet[]; categories: LandingFacet[] }>("/api/public/landing-links"),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
