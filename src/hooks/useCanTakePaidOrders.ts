import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

interface PaymentSettingsRow {
  organizer: { id: string };
  /** Computed by the server with the same rule checkout uses: a connected account (or direct UPI) that can take real payments. */
  canTakePaidOrders?: boolean;
}

/**
 * Whether buyers can pay this organizer for paid tickets right now. Undefined while loading, when the
 * caller can't see payment settings (403), or when not asked (`enabled` false). Shares the payment
 * settings request (and its cache) with the Settings payment cards.
 */
export function useCanTakePaidOrders(organizerId: string | undefined, enabled = true): boolean | undefined {
  const query = useQuery({
    queryKey: ["organizer-payment-account"],
    queryFn: () => api.get<{ organizers: PaymentSettingsRow[] }>("/api/organizer/payment-account").then((r) => r.organizers),
    retry: false,
    enabled: Boolean(organizerId) && enabled,
  });
  return query.data?.find((row) => row.organizer.id === organizerId)?.canTakePaidOrders;
}
