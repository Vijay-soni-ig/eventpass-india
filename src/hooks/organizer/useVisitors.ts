import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { visitorQuery, type VisitorView, type VisitorsPage } from "@/lib/visitorList";

/**
 * One page of the organizer's ticket holders across all their events — new
 * event tickets and older exhibition bookings together (GET /api/bookings/visitors,
 * scoped to the organizers where the user has booking:view). Filtering, counts
 * and paging happen on the server; the previous page stays on screen while the
 * next one loads.
 */
export function useOrganizerVisitors(filters: { event: string; view: VisitorView; search: string; page: number }) {
  const query = visitorQuery(filters);
  return useQuery({
    queryKey: ["organizer-visitors", query],
    queryFn: () => api.get<VisitorsPage>(`/api/bookings/visitors${query}`),
    placeholderData: keepPreviousData,
  });
}
