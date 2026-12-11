import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { VisitorEventOption } from "@/lib/visitorList";

export interface LeadAnalytics {
  totalLeads: number;
  byStatus: Record<string, number>;
  byExhibitor: { exhibitorBusinessId: string; name: string; count: number; converted: number }[];
  byDay: { date: string; count: number }[];
  /** Converted out of leads that reached an outcome (converted or lost). */
  conversionRate: number;
  events: VisitorEventOption[];
}

/** Lead analytics over the same leads as the Leads list (exhibition and event leads), for all events or one. */
export function useLeadAnalytics(event: string = "all") {
  return useQuery({
    queryKey: ["lead-analytics", event],
    queryFn: () => api.get<LeadAnalytics>(`/api/organizer/leads/analytics${event !== "all" ? `?event=${encodeURIComponent(event)}` : ""}`),
  });
}
