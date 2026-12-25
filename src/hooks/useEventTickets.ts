import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { TicketPayload } from "@/lib/eventTicketForm";

export type EventTicketStatus = "ACTIVE" | "INACTIVE" | "ARCHIVED";

/** A ticket type as the organizer sees it, with live inventory. `price` is a decimal string from the API. */
export interface OrganizerEventTicket {
  id: string;
  eventId: string;
  name: string;
  description: string | null;
  price: string;
  currency: string;
  capacity: number;
  maxPerOrder: number;
  maxPerAttendee: number | null;
  lowStockPercent?: number;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  status: EventTicketStatus;
  sortOrder: number;
  /** Where the ticket works inside the event; empty means everywhere. */
  accessZones?: string[];
  sold: number;
  reserved: number;
  remaining: number;
}

const ticketsKey = (eventId: string | undefined) => ["event-tickets", "organizer", eventId];

export function useEventTicketTypes(eventId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ticketsKey(eventId),
    queryFn: () => api.get<{ tickets: OrganizerEventTicket[] }>("/api/organizer/event-tickets?eventId=" + eventId).then((r) => r.tickets),
    enabled: !!eventId && enabled,
    retry: false,
  });
}

/** How many visitors asked to be emailed when this event's tickets go on sale. */
export function useSaleAlertsWaiting(eventId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["event-tickets", "organizer", eventId, "sale-alerts"],
    queryFn: () => api.get<{ waiting: number }>("/api/organizer/event-tickets/sale-alerts?eventId=" + eventId).then((r) => r.waiting),
    enabled: !!eventId && enabled,
    retry: false,
  });
}

export function useCreateEventTicketType(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: TicketPayload & { currency?: string }) =>
      api.post<{ ticket: OrganizerEventTicket }>("/api/organizer/event-tickets", { eventId, ...data }).then((r) => r.ticket),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ticketsKey(eventId) }),
      queryClient.invalidateQueries({ queryKey: ["organizer-ticket-types"] }),
    ]),
  });
}

export function useUpdateEventTicketType(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<TicketPayload> }) =>
      api.patch<{ ticket: OrganizerEventTicket }>("/api/organizer/event-tickets/" + id, data).then((r) => r.ticket),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ticketsKey(eventId) }),
      queryClient.invalidateQueries({ queryKey: ["organizer-ticket-types"] }),
    ]),
  });
}

export function useArchiveEventTicketType(eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<{ ticket: OrganizerEventTicket }>("/api/organizer/event-tickets/" + id),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ticketsKey(eventId) }),
      queryClient.invalidateQueries({ queryKey: ["organizer-ticket-types"] }),
    ]),
  });
}
