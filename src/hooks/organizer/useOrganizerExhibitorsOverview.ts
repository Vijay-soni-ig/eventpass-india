import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { ExhibitionStatus } from "@/types/exhibitor";
import type { ExhibitionExhibitor } from "./useExhibitionExhibitors";
import type { EventApplicationStatus, ExhibitorListRow } from "@/lib/exhibitorList";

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

export interface OrganizerEventApplicationRow {
  id: string;
  eventId: string;
  eventName: string;
  status: EventApplicationStatus;
  applicationNote: string | null;
  reviewNote: string | null;
  createdAt: string;
  business: { id: string; companyName: string | null } | null;
}

export interface OrganizerExhibitorsOverview {
  exhibitions: OrganizerExhibitorsExhibition[];
  participants: OrganizerExhibitorRow[];
  /** Other kinds of events with the Exhibitors module on. */
  events?: { id: string; title: string; status: string; startDate: string | null }[];
  eventParticipants?: OrganizerEventApplicationRow[];
}

export interface ExhibitorEventOption {
  value: string;
  label: string;
}

export const ORGANIZER_EXHIBITORS_OVERVIEW_KEY = ["organizer-exhibitors-overview"] as const;

/** Both kinds of application as one list. */
export function exhibitorRowsOf(data: OrganizerExhibitorsOverview | undefined): ExhibitorListRow[] {
  if (!data) return [];
  return [
    ...data.participants.map((row): ExhibitorListRow => ({
      key: `exhibition:${row.id}`,
      kind: "exhibition",
      id: row.id,
      parentId: row.exhibitionId,
      parentName: row.exhibitionName,
      status: row.status,
      createdAt: row.createdAt,
      business: row.business ?? null,
      stalls: row.stalls,
      applicationNote: null,
      reviewNote: row.reviewNote ?? null,
    })),
    ...(data.eventParticipants ?? []).map((row): ExhibitorListRow => ({
      key: `event:${row.id}`,
      kind: "event",
      id: row.id,
      parentId: row.eventId,
      parentName: row.eventName,
      status: row.status,
      createdAt: row.createdAt,
      business: row.business,
      stalls: [],
      applicationNote: row.applicationNote,
      reviewNote: row.reviewNote,
    })),
  ];
}

/**
 * Every exhibitor application the organizer can see, in one request (GET /api/exhibitions/exhibitors):
 * to their exhibitions, and to their other events that take exhibitors. The server applies the same
 * permission and tenant scope as each event's own Applications tab.
 */
export function useOrganizerExhibitorsOverview() {
  const query = useQuery({
    queryKey: ORGANIZER_EXHIBITORS_OVERVIEW_KEY,
    queryFn: () => api.get<OrganizerExhibitorsOverview>("/api/exhibitions/exhibitors"),
  });
  const rows = useMemo(() => exhibitorRowsOf(query.data), [query.data]);
  const events = useMemo<ExhibitorEventOption[]>(
    () => [
      ...(query.data?.exhibitions ?? []).map((ex) => ({ value: `exhibition:${ex.id}`, label: ex.name })),
      ...(query.data?.events ?? []).map((ev) => ({ value: `event:${ev.id}`, label: ev.title })),
    ],
    [query.data]
  );
  return {
    rows,
    events,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}
