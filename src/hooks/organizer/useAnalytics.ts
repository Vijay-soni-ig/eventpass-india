import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface OrganizerDashboardMetrics {
  totalExhibitions: number;
  activeExhibitions: number;
  confirmedExhibitors: number;
  totalExhibitorsAllStatuses: number;
  totalStalls: number;
  occupiedStalls: number;
  totalVisitors: number;
  totalCheckIns: number;
  attendanceRate: number;
  ticketRevenue: number | null;
  stallRevenue: number | null;
  totalRevenue: number | null;
  totalLeads: number | null;
  convertedLeads: number | null;
  leadConversionRate: number | null;
}

export function useOrganizerDashboardMetrics(params: { exhibitionId?: string; from?: string; to?: string } = {}) {
  const query = new URLSearchParams();
  if (params.exhibitionId) query.set("exhibitionId", params.exhibitionId);
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  const qs = query.toString();

  return useQuery({
    queryKey: ["organizer-dashboard-metrics", params],
    queryFn: () => api.get<OrganizerDashboardMetrics>(`/api/organizer/analytics/dashboard${qs ? `?${qs}` : ""}`),
  });
}

export interface ExhibitionAnalytics {
  visitorsOverTime: { date: string; count: number }[];
  checkInsOverTime: { date: string; count: number }[];
  peakEntryPeriods: { hour: number; count: number }[];
  ticketSales: { ticketTypeId: string; name: string; capacity: number; sold: number; revenue: number }[];
  revenue: { ticket: number | null; stall: number | null; total: number } | null;
  stallOccupancy: { total: number; sold: number; reserved: number; available: number };
  exhibitorsCount: number;
  leads: { total: number; byStatus: Record<string, number> } | null;
  leadsPerExhibitor: { exhibitionExhibitorId: string; name: string; leadCount: number }[] | null;
  topExhibitors: { exhibitionExhibitorId: string; name: string; leadCount: number }[] | null;
}

export function useExhibitionAnalytics(exhibitionId: string | undefined, params: { from?: string; to?: string } = {}) {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  const qs = query.toString();

  return useQuery({
    queryKey: ["exhibition-analytics", exhibitionId, params],
    queryFn: () => api.get<ExhibitionAnalytics>(`/api/organizer/analytics/exhibitions/${exhibitionId}${qs ? `?${qs}` : ""}`),
    enabled: !!exhibitionId,
  });
}


export interface ParticipantAnalytics {
  event: { id: string; title: string; status: string };
  participants: {
    total: number;
    active: number;
    inactive: number;
    archived: number;
    public: number;
    private: number;
    byType: Record<string, number>;
    byStatus: Record<string, number>;
  };
  profileCompleteness: { complete: number; incomplete: number; rate: number };
  engagement: {
    media: number;
    documents: number;
    contacts: number;
    scheduledSpeakerAssignments: number;
    sponsorPackageAssignments: number;
    vendorServiceAssignments: number;
    activityEvents: number;
  };
  generatedAt: string;
}

export function useParticipantAnalytics(eventId: string | undefined) {
  return useQuery({
    queryKey: ["participant-analytics", eventId],
    queryFn: () => api.get<ParticipantAnalytics>(`/api/organizer/event-analytics/${eventId}/participants`),
    enabled: !!eventId,
  });
}

export interface OrganizerAttentionItem {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  context: string;
  actionLabel: string;
  actionHref: string;
}

/** Actionable items for the organizer dashboard, scoped server-side to the caller's permissions. */
export function useOrganizerAttention() {
  return useQuery({
    queryKey: ["organizer-attention"],
    queryFn: async () => (await api.get<{ items: OrganizerAttentionItem[] }>("/api/organizer/analytics/attention")).items,
  });
}

export interface OrganizerTrends {
  days: Array<{ date: string; tickets: number; revenue: number | null }>;
  topEvents: Array<{ id: string; title: string; tickets: number; revenue: number | null }>;
}

/** Daily tickets and money for the dashboard charts, for the last `days` days. */
export function useOrganizerTrends(days: number) {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return useQuery({
    queryKey: ["organizer-trends", days],
    queryFn: () => api.get<OrganizerTrends>(`/api/organizer/analytics/trends?from=${from}&to=${to}`),
    staleTime: 60_000,
  });
}
