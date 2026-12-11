import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { leadQuery, type LeadView, type OrganizerLeadsPage } from "@/lib/leadList";
import type { Lead, LeadStatus, LeadPriority } from "@/hooks/exhibitor/useLeads";

export type { Lead, LeadStatus, LeadPriority };

/** One page of every lead at the organizer's events: exhibition leads and event leads together. */
export function useOrganizerLeadsOverview(filters: { event: string; view: LeadView; search: string; page: number }) {
  const query = leadQuery(filters);
  return useQuery({
    queryKey: ["organizer-leads", "overview", query],
    queryFn: () => api.get<OrganizerLeadsPage>(`/api/organizer/leads/overview${query}`),
    placeholderData: keepPreviousData,
  });
}

/** One lead; `kind: "event"` reads an event lead, shaped like an exhibition lead. */
export function useOrganizerLead(id: string | undefined, kind: "exhibition" | "event" = "exhibition") {
  return useQuery({
    queryKey: ["organizer-leads", "detail", kind, id],
    queryFn: () => api.get<{ lead: Lead }>(`/api/organizer/leads/${kind === "event" ? "event/" : ""}${id}`).then((r) => r.lead),
    enabled: !!id,
  });
}
