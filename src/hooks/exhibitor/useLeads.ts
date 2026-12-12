import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, getActiveExhibitorBusinessId, getToken } from "@/lib/apiClient";

export type LeadStatus = "new" | "contacted" | "interested" | "negotiation" | "converted" | "lost";
export type LeadPriority = "low" | "medium" | "high";
export type LeadSource = "qr_scan" | "manual";

export interface Lead {
  id: string;
  exhibitionExhibitorId: string;
  ticketBookingId: string | null;
  visitorName: string | null;
  visitorEmail: string | null;
  visitorPhone: string | null;
  source: LeadSource;
  capturedByUserId: string | null;
  assignedToUserId: string | null;
  status: LeadStatus;
  priority: LeadPriority;
  notes: string | null;
  followUpDate: string | null;
  capturedAt: string;
  createdAt: string;
  updatedAt: string;
  exhibitionExhibitor: {
    id: string;
    exhibition: { id: string; name: string; city: string | null };
    business: { id: string; companyName: string | null };
  };
  ticketBooking: { id: string; attendeeName: string | null; attendeeEmail: string | null; attendeePhone: string | null } | null;
  capturedByUser: { id: string; fullName: string | null; email: string } | null;
  assignedToUser: { id: string; fullName: string | null; email: string } | null;
}

export interface LeadFilters {
  search?: string;
  status?: LeadStatus;
  priority?: LeadPriority;
  exhibitionId?: string;
  assignedToUserId?: string;
}

export interface LeadPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginatedLeads {
  leads: Lead[];
  pagination: LeadPagination;
}

function toQueryString(filters: object = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  });
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** The selected business, sent so lists and exports cover only it (the server checks it is one of the caller's). */
function businessHeader(): Record<string, string> | undefined {
  const businessId = getActiveExhibitorBusinessId();
  return businessId ? { "X-Exhibitor-Business-Id": businessId } : undefined;
}

export function useLeads(filters: LeadFilters = {}, page = 1, pageSize = 25) {
  const query = toQueryString({ ...filters, page: String(page), pageSize: String(pageSize) });
  const businessId = getActiveExhibitorBusinessId();
  return useQuery({
    queryKey: ["leads", "list", businessId ?? "all", filters, page, pageSize],
    queryFn: () => api.get<PaginatedLeads>(`/api/leads${query}`, businessHeader()),
    placeholderData: (previousData) => previousData,
  });
}

export function useLead(id: string | undefined) {
  return useQuery({
    queryKey: ["leads", "detail", id],
    queryFn: () => api.get<{ lead: Lead }>(`/api/leads/${id}`).then((r) => r.lead),
    enabled: !!id,
  });
}

export function useCaptureLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      exhibitionExhibitorId: string;
      ticketBookingId?: string;
      visitorName?: string;
      visitorEmail?: string;
      visitorPhone?: string;
      source?: LeadSource;
      notes?: string;
      priority?: LeadPriority;
    }) => api.post<{ lead: Lead }>("/api/leads", data).then((r) => r.lead),
    // Phase 21E: also invalidate lead analytics — capturing a lead changes
    // totalLeads/conversionRate/etc, and without this a component that stays
    // mounted across both the capture action and a later analytics read
    // (e.g. the same page holding both) would show stale numbers.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitor-lead-analytics"] });
    },
  });
}

export function useUpdateLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      status?: LeadStatus;
      priority?: LeadPriority;
      notes?: string | null;
      followUpDate?: string | null;
      assignedToUserId?: string | null;
    }) => api.patch<{ lead: Lead }>(`/api/leads/${id}`, data).then((r) => r.lead),
    // Phase 21E: a status change (e.g. -> converted/lost) changes analytics
    // too — same reasoning as useCaptureLead above.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitor-lead-analytics"] });
    },
  });
}

export interface ExhibitorLeadAnalytics {
  totalLeads: number;
  newLeads: number;
  contactedLeads: number;
  convertedLeads: number;
  lostLeads: number;
  conversionRate: number;
  followUpsDue: number;
  visitorsInteractedWith: number;
}

export function useExhibitorLeadAnalytics(options: { enabled?: boolean; businessId?: string } = {}) {
  const activeBusinessId = options.businessId ?? getActiveExhibitorBusinessId();
  return useQuery({
    // Analytics are explicitly scoped by the API to one selected business.
    // Include that business in the cache key so switching businesses cannot
    // reuse another business's totals.
    queryKey: ["exhibitor-lead-analytics", activeBusinessId ?? "unselected"],
    queryFn: () =>
      api.get<ExhibitorLeadAnalytics>(
        "/api/leads/analytics",
        activeBusinessId ? { "X-Exhibitor-Business-Id": activeBusinessId } : undefined
      ),
    enabled: options.enabled ?? true,
  });
}

/** Triggers a browser download of the filtered lead list as CSV. */
export async function exportLeads(filters: LeadFilters = {}) {
  const apiUrl = import.meta.env.VITE_API_URL || "";
  const token = getToken();
  const res = await fetch(`${apiUrl}/api/leads/export${toQueryString(filters)}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...businessHeader() },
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
