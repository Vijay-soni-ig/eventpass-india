import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface UniversalCheckInTicket {
  id: string;
  eventId: string;
  ticketCode: string;
  attendeeName: string;
  attendeeEmail: string;
  status: string;
  seatLabel?: string | null;
  checkedInAt: string | null;
}

export interface UniversalCheckInResponse {
  success: true;
  ticket: UniversalCheckInTicket;
  checkIn: { id: string; eventTicketId: string; eventId: string; method: string; scannedAt: string };
}

/** A scan sends the QR payload; checking someone in by hand sends the ticket id found with the lookup. */
export type UniversalCheckInInput = { qrPayload: string; eventId?: string; zone?: string } | { ticketId: string; eventId: string; zone?: string };

export function useUniversalEventTicketCheckIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UniversalCheckInInput) => api.post<UniversalCheckInResponse>("/api/event-ticket-check-ins", input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["event-ticket-check-in-lookup"] });
      // The counts above the scanner update with the scan, not on the next 5-second poll.
      void queryClient.invalidateQueries({ queryKey: ["universal-event-ticket-check-in-summary"] });
    },
  });
}

export interface CheckInLookupTicket {
  id: string;
  ticketCode: string;
  attendeeName: string;
  attendeeEmail: string;
  status: "ACTIVE" | "USED" | "CANCELLED" | "REFUNDED";
  checkedInAt: string | null;
  ticketTypeName: string;
  seatLabel?: string | null;
  /** "booking": an exhibition's older ticket booking, checked in by its QR code like a scan. */
  source: "ticket" | "booking";
  qrCode: string | null;
}

/** An event's tickets matching a ticket code, name or email (at least 2 characters). */
export function useEventTicketCheckInLookup(eventId: string, query: string) {
  const q = query.trim();
  return useQuery({
    queryKey: ["event-ticket-check-in-lookup", eventId, q],
    queryFn: () =>
      api.get<{ tickets: CheckInLookupTicket[] }>(
        `/api/event-ticket-check-ins/lookup?eventId=${encodeURIComponent(eventId)}&q=${encodeURIComponent(q)}`,
      ),
    enabled: Boolean(eventId) && q.length >= 2,
  });
}


export interface UniversalCheckInSummary {
  event: { id: string; title: string; status: string; archived: boolean };
  counts: {
    total: number;
    active: number;
    used: number;
    cancelled: number;
    refunded: number;
    checkInRate: number;
  };
  recentScans: Array<{
    id: string;
    scannedAt: string;
    method: string;
    eventTicket: {
      ticketCode: string;
      attendeeName: string;
      eventTicketType: { name: string };
    };
  }>;
}

export function useUniversalEventTicketCheckInSummary(eventId: string) {
  return useQuery({
    queryKey: ["universal-event-ticket-check-in-summary", eventId],
    queryFn: () => api.get<UniversalCheckInSummary>(`/api/event-ticket-check-ins/summary?eventId=${encodeURIComponent(eventId)}`),
    enabled: Boolean(eventId),
    refetchInterval: 5000,
  });
}

/** The zones this event's tickets are limited to (empty when every ticket works everywhere). */
export function useEventCheckInZones(eventId: string) {
  return useQuery({
    queryKey: ["event-ticket-check-in-zones", eventId],
    queryFn: () => api.get<{ zones: string[] }>(`/api/event-ticket-check-ins/zones?eventId=${encodeURIComponent(eventId)}`).then((r) => r.zones),
    enabled: Boolean(eventId),
    retry: false,
  });
}
