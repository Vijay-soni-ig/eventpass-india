import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

/** A visitor's answer on a public event (interested, going, not for me) and how many people are interested or going. */
export type InterestChoice = "INTERESTED" | "GOING" | "NOT_FOR_ME";

export interface EventInterestState {
  /** Interested or going. */
  interested: boolean;
  choice: InterestChoice | null;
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
  const choose = useMutation({ mutationFn: (choice: InterestChoice) => api.post<EventInterestState>(`/api/event-interests/${eventId}`, { choice }), onSuccess: done });
  const remove = useMutation({ mutationFn: () => api.delete<EventInterestState>(`/api/event-interests/${eventId}`), onSuccess: done });
  return { choose, remove };
}

export interface InterestedEvent {
  id: string;
  createdAt: string;
  choice: InterestChoice;
  event: {
    id: string; title: string; eventType: string; coverImageUrl: string | null; startDate: string | null; endDate: string | null;
    venue: string | null; city: string | null; attendanceMode?: "IN_PERSON" | "ONLINE" | "HYBRID";
    category: { name: string } | null; organizer: { name: string };
  };
}

export function useMyInterestedEvents(choice: InterestChoice, page: number) {
  return useQuery({
    queryKey: ["event-interests-mine", choice, page],
    queryFn: () => api.get<{ items: InterestedEvent[]; total: number; page: number; pageSize: number }>(`/api/event-interests/mine?choice=${choice}&page=${page}`),
    retry: 1,
  });
}

export interface SuggestedStall {
  id: string;
  companyName: string | null;
  logoUrl: string | null;
  boothNumber: string | null;
  /** Their public page, when they have one. */
  pageId: string | null;
  stall: { id: string; code: string | null } | null;
  /** The product that matched what the visitor looks for. */
  matched: string;
}

/** Stalls at one event that show what this visitor looks for. */
export function useSuggestedStalls(eventId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["event-suggested-stalls", eventId],
    queryFn: () => api.get<{ lookingFor: string[]; exhibitors: number; stalls: SuggestedStall[] }>(`/api/event-interests/${eventId}/stalls`),
    enabled,
    retry: 1,
  });
}
