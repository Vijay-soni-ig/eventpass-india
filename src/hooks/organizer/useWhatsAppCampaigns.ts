import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface WhatsAppCampaign {
  id: string;
  organizerId: string;
  eventId: string;
  eventTitle: string;
  name: string;
  message: string;
  audience: "CONFIRMED_REGISTRATIONS" | "TICKET_HOLDERS";
  status: "DRAFT" | "SCHEDULED" | "SENDING" | "COMPLETED" | "CANCELLED" | "QUEUED";
  scheduledAt: string | null;
  createdAt: string;
  updatedAt: string;
  recipientCount: number;
  pendingCount: number;
  /** WhatsApp messages the provider accepted (sent, delivered or read). */
  sentCount: number;
  /** Messages that failed or were suppressed. */
  failedCount: number;
}

export interface WhatsAppAudienceSize {
  audience: WhatsAppCampaign["audience"];
  /** Everyone in the audience. */
  total: number;
  /** Those who opted in to WhatsApp updates: the only people a campaign reaches. */
  optedIn: number;
}

/** How many people a campaign for this event and audience would reach. */
export function useWhatsAppAudienceSize(eventId: string | undefined, audience: WhatsAppCampaign["audience"], enabled = true) {
  return useQuery({
    queryKey: [...KEY, "audience", eventId, audience],
    queryFn: () => api.get<WhatsAppAudienceSize>(`/api/organizer/whatsapp-campaigns/audience?eventId=${encodeURIComponent(eventId!)}&audience=${audience}`),
    enabled: enabled && Boolean(eventId),
  });
}

const KEY = ["organizer-whatsapp-campaigns"];

export function useWhatsAppCampaigns(eventId?: string) {
  return useQuery({
    queryKey: [...KEY, eventId ?? "all"],
    queryFn: () => api.get<{ campaigns: WhatsAppCampaign[]; total: number }>(
      eventId ? `/api/organizer/whatsapp-campaigns?eventId=${encodeURIComponent(eventId)}` : "/api/organizer/whatsapp-campaigns",
    ),
    // While a campaign is still sending, keep its delivery counts moving instead of waiting for a reload.
    refetchInterval: (query) => {
      const campaigns = query.state.data?.campaigns ?? [];
      const sending = campaigns.some(
        (c) => c.status !== "DRAFT" && c.status !== "CANCELLED" && c.status !== "COMPLETED" && c.recipientCount - c.sentCount - c.failedCount > 0,
      );
      return sending ? 4000 : false;
    },
  });
}

export function useCreateWhatsAppCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { eventId: string; name: string; message: string; audience: WhatsAppCampaign["audience"] }) =>
      api.post<{ campaign: WhatsAppCampaign }>("/api/organizer/whatsapp-campaigns", input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useSendWhatsAppCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ campaignId: string; queuedRecipients: number }>(`/api/organizer/whatsapp-campaigns/${id}/send`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useCancelWhatsAppCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ cancelled: boolean }>(`/api/organizer/whatsapp-campaigns/${id}/cancel`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
