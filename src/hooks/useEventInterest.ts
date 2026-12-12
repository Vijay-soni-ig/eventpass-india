import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

/** "I'm interested" on a public event: whether this visitor is, and how many people are. Mirrors the save and follow hooks. */
export interface EventInterestState {
  interested: boolean;
  interestedCount: number;
}

export function useEventInterestState(eventId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["event-interest-state", eventId],
    queryFn: () => api.get<EventInterestState>(`/api/event-interests/${eventId}`),
    enabled: enabled && !!eventId,
    retry: 1,
    retryDelay: 500,
  });
}

export function useToggleEventInterest(eventId: string | undefined) {
  const queryClient = useQueryClient();
  const key = ["event-interest-state", eventId];
  const done = (data: EventInterestState) => {
    queryClient.setQueryData(key, data);
    void queryClient.invalidateQueries({ queryKey: ["event-interests-mine"] });
  };
  const add = useMutation({ mutationFn: () => api.post<EventInterestState>(`/api/event-interests/${eventId}`), onSuccess: done });
  const remove = useMutation({ mutationFn: () => api.delete<EventInterestState>(`/api/event-interests/${eventId}`), onSuccess: done });
  return { add, remove };
}

export interface InterestedEvent {
  id: string;
  createdAt: string;
  event: {
    id: string; title: string; eventType: string; coverImageUrl: string | null; startDate: string | null; endDate: string | null;
    venue: string | null; city: string | null; attendanceMode?: "IN_PERSON" | "ONLINE" | "HYBRID";
    category: { name: string } | null; organizer: { name: string };
  };
}

export function useMyInterestedEvents(page: number) {
  return useQuery({
    queryKey: ["event-interests-mine", page],
    queryFn: () => api.get<{ items: InterestedEvent[]; total: number; page: number; pageSize: number }>(`/api/event-interests/mine?page=${page}`),
    retry: 1,
  });
}
