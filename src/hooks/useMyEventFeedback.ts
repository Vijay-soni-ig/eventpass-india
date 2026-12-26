import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { FeedbackAnswer } from "@/components/events/EventFeedbackForm";

export type MyEventFeedback = { canRate: boolean; open: boolean; answer: FeedbackAnswer | null };

const key = (eventId: string | undefined) => ["my-event-feedback", eventId];

/** Whether the signed-in visitor can rate this event on its page (they went, it's over), and their answer so far. */
export function useMyEventFeedback(eventId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: key(eventId),
    queryFn: () => api.get<MyEventFeedback>(`/api/my-event-feedback/${eventId}`),
    enabled: enabled && !!eventId,
    retry: 1,
  });
}

export function useSaveMyEventFeedback(eventId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { rating: number; comment: string | null }) => api.put<{ answer: FeedbackAnswer }>(`/api/my-event-feedback/${eventId}`, input),
    onSuccess: ({ answer }) => queryClient.setQueryData<MyEventFeedback>(key(eventId), (old) => old ? { ...old, answer } : old),
  });
}
