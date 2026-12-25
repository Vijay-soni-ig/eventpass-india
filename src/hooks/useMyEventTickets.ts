import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/hooks/useAuth";

export interface MyEventTicket { id: string; eventId: string; status: "ACTIVE" | "USED" | "CANCELLED" | "REFUNDED"; ticketTypeName: string; orderStatus?: string }

/** The signed-in visitor's tickets for one event that still count: not cancelled or refunded, and not on an order still waiting for payment. Empty when signed out. */
export function useMyEventTickets(eventId: string | undefined) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["event-tickets", "mine", eventId],
    queryFn: () => api.get<{ tickets: MyEventTicket[] }>(`/api/event-tickets/mine?eventId=${encodeURIComponent(eventId!)}`).then((r) => r.tickets),
    enabled: Boolean(user && eventId),
    staleTime: 60 * 1000,
    retry: false,
  });
  return (query.data ?? []).filter((ticket) => (ticket.status === "ACTIVE" || ticket.status === "USED") && ticket.orderStatus !== "PAYMENT_PENDING");
}
