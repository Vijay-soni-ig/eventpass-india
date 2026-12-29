import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { withReportLimits } from "@/lib/reportPeriod";
import { visitorQuery, type VisitorView, type VisitorsPage } from "@/lib/visitorList";

/** What a link to Visitors can limit it to; `dates=arrived` counts the day they came, not the day they bought. */
export const VISITOR_LIMITS = ["from", "to", "dates"] as const;

/**
 * One page of the organizer's ticket holders across all their events — new
 * event tickets and older exhibition bookings together (GET /api/bookings/visitors,
 * scoped to the organizers where the user has booking:view). Filtering, counts
 * and paging happen on the server; the previous page stays on screen while the
 * next one loads.
 */
export function useOrganizerVisitors(filters: { event: string; view: VisitorView; search: string; page: number }, limits: URLSearchParams = new URLSearchParams()) {
  const query = withReportLimits(visitorQuery(filters), limits, VISITOR_LIMITS);
  return useQuery({
    queryKey: ["organizer-visitors", query],
    queryFn: () => api.get<VisitorsPage>(`/api/bookings/visitors${query}`),
    placeholderData: keepPreviousData,
  });
}
