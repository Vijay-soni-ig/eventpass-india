import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { OrganizerTicketTypesResponse } from "@/lib/ticketTypeList";

/**
 * Every ticket type across the organizer's events with sold, held and revenue
 * (GET /api/bookings/ticket-types). Exhibition types count both older bookings
 * and orders through the event checkout. Revenue is null without payment access.
 */
export function useOrganizerTicketTypes() {
  return useQuery({
    queryKey: ["organizer-ticket-types"],
    queryFn: () => api.get<OrganizerTicketTypesResponse>("/api/bookings/ticket-types"),
  });
}
