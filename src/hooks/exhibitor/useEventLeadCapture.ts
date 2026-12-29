import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { VisitorAtStall } from "@/hooks/exhibitor/useExhibitorExpoPass";

export interface LeadCaptureContext {
  contextId: string;
  participationId: string;
  participationType: "EXHIBITION" | "EVENT";
  exhibitorBusinessId: string;
  exhibitionExhibitorId: string | null;
  eventExhibitorParticipationId: string | null;
  exhibitionId: string | null;
  exhibitionName: string | null;
  eventId: string;
  eventTitle: string;
  eventStatus: string;
  business: { id: string; companyName: string | null };
  stalls: { id: string; code: string; status: string; exhibitionExhibitorId: string | null }[];
}

export interface ResolvedLeadTicket {
  ticket: {
    id: string;
    status: string;
    attendeeName: string | null;
    attendeeEmail: string | null;
    attendeePhone: string | null;
    ticketCode: string;
  };
  exhibitorBusinessId: string;
  exhibitionExhibitorId: string | null;
  eventExhibitorParticipationId: string | null;
}

export function useLeadCaptureContexts() {
  return useQuery({
    queryKey: ["event-lead-capture-contexts"],
    queryFn: () => api.get<{ contexts: LeadCaptureContext[] }>("/api/event-leads/capture-contexts").then((r) => r.contexts),
  });
}

export function useResolveLeadTicketQr() {
  return useMutation({
    mutationFn: ({
      eventId,
      exhibitorBusinessId,
      exhibitionExhibitorId,
      eventExhibitorParticipationId,
      qrPayload,
    }: {
      eventId: string;
      exhibitorBusinessId: string;
      exhibitionExhibitorId?: string;
      eventExhibitorParticipationId?: string;
      qrPayload: string;
    }) => api.post<ResolvedLeadTicket>("/api/event-leads/capture-contexts/resolve-qr", {
      eventId,
      exhibitorBusinessId,
      exhibitionExhibitorId,
      eventExhibitorParticipationId,
      qrPayload,
    }),
  });
}

export function useCaptureLeadFromTicket() {
  return useMutation({
    mutationFn: (data: {
      eventId: string;
      ticketId: string;
      exhibitorBusinessId: string;
      exhibitionExhibitorId?: string;
      eventExhibitorParticipationId?: string;
      stallId?: string;
      priority?: "LOW" | "MEDIUM" | "HIGH";
      notes?: string;
    }) => api.post<{ lead?: unknown; leadId?: string; duplicate: boolean; expoPass?: VisitorAtStall | null }>("/api/event-leads/from-ticket", data),
  });
}
