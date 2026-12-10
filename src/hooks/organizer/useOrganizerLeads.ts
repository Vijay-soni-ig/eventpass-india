import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, getToken } from "@/lib/apiClient";
import { leadQuery, type LeadView, type OrganizerLeadsPage } from "@/lib/leadList";
import type { Lead, LeadStatus, LeadPriority } from "@/hooks/exhibitor/useLeads";

export type { Lead, LeadStatus, LeadPriority };

export interface OrganizerLeadFilters {
  search?: string;
  status?: LeadStatus;
  priority?: LeadPriority;
  exhibitionId?: string;
  exhibitorBusinessId?: string;
}

function toQueryString(filters: OrganizerLeadFilters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** Organizer-scoped mirror of hooks/exhibitor/useLeads.ts — calls /api/organizer/leads (see server/src/routes/organizerLeads.ts), never the exhibitor-only /api/leads. */
export function useOrganizerLeads(filters: OrganizerLeadFilters = {}) {
  return useQuery({
    queryKey: ["organizer-leads", filters],
    queryFn: () => api.get<{ leads: Lead[] }>(`/api/organizer/leads${toQueryString(filters)}`).then((r) => r.leads),
  });
}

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

/** Triggers a browser download of the filtered lead list as CSV, scoped to the organizer's own tenant. */
export async function exportOrganizerLeads(filters: OrganizerLeadFilters = {}) {
  const apiUrl = import.meta.env.VITE_API_URL || "";
  const token = getToken();
  const res = await fetch(`${apiUrl}/api/organizer/leads/export${toQueryString(filters)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Failed to export leads");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `leads-${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
