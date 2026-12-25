import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

const key = (eventId: string | undefined) => ["event-sale-alert", eventId];

/** Whether the signed-in visitor asked to be emailed when this event's tickets go on sale. */
export function useSaleAlertState(eventId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: key(eventId),
    queryFn: () => api.get<{ on: boolean }>(`/api/event-sale-alerts/${eventId}`).then((r) => r.on),
    enabled: enabled && !!eventId,
    retry: 1,
  });
}

export function useToggleSaleAlert(eventId: string | undefined) {
  const queryClient = useQueryClient();
  const set = (on: boolean) => queryClient.setQueryData(key(eventId), on);
  const turnOn = useMutation({ mutationFn: () => api.post<{ on: boolean }>("/api/event-sale-alerts", { eventId }), onSuccess: () => set(true) });
  const turnOff = useMutation({ mutationFn: () => api.delete<void>(`/api/event-sale-alerts/${eventId}`), onSuccess: () => set(false) });
  return { turnOn, turnOff };
}
