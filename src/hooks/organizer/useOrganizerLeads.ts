import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { leadQuery, type LeadView, type OrganizerLeadsPage } from "@/lib/leadList";

type Person = { id: string; fullName: string | null; email: string };

/** A lead as the organizer sees it (read-only); status and priority come lower-cased. */
export interface OrganizerLead {
  id: string;
  visitorName: string | null;
  visitorEmail: string | null;
  visitorPhone: string | null;
  companyName: string | null;
  status: string;
  priority: string;
  notes: string | null;
  capturedAt: string;
  capturedByUser: Person | null;
  assignedToUser: Person | null;
  /** Where it was captured: the exhibition (or the event, for an event without one) and the exhibitor. */
  exhibitionExhibitor: {
    exhibition: { id: string; name: string };
    business: { id: string | null; companyName: string | null };
  };
}

/** One page of every lead at the organizer's events and exhibitions. */
export function useOrganizerLeadsOverview(filters: { event: string; view: LeadView; search: string; page: number }) {
  const query = leadQuery(filters);
  return useQuery({
    queryKey: ["organizer-leads", "overview", query],
    queryFn: () => api.get<OrganizerLeadsPage>(`/api/organizer/leads/overview${query}`),
    placeholderData: keepPreviousData,
  });
}

/** One lead at the organizer's events. */
export function useOrganizerLead(id: string | undefined) {
  return useQuery({
    queryKey: ["organizer-leads", "detail", id],
    queryFn: () => api.get<{ lead: OrganizerLead }>(`/api/organizer/leads/event/${id}`).then((r) => r.lead),
    enabled: !!id,
  });
}
