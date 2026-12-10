import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { ExhibitionStatus } from "@/types/exhibitor";
import type { ExhibitionExhibitor } from "./useExhibitionExhibitors";

export interface OrganizerExhibitorRow extends Omit<ExhibitionExhibitor, "stalls"> {
  exhibitionName: string;
  createdAt: string;
  stalls: { id: string; code: string | null }[];
}

export interface OrganizerExhibitorsExhibition {
  id: string;
  name: string;
  status: ExhibitionStatus;
  startDate: string | null;
}

export const ORGANIZER_EXHIBITORS_OVERVIEW_KEY = ["organizer-exhibitors-overview"] as const;

/**
 * Every exhibitor application across the exhibitions the organizer can see, in
 * one request (GET /api/exhibitions/exhibitors). The server applies the same
 * permission and tenant scope as the per-exhibition Exhibitors tab.
 */
export function useOrganizerExhibitorsOverview() {
  const query = useQuery({
    queryKey: ORGANIZER_EXHIBITORS_OVERVIEW_KEY,
    queryFn: () =>
      api.get<{ exhibitions: OrganizerExhibitorsExhibition[]; participants: OrganizerExhibitorRow[] }>("/api/exhibitions/exhibitors"),
  });
  return {
    rows: query.data?.participants ?? [],
    exhibitions: query.data?.exhibitions ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}
