import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type EventSessionStatus = "DRAFT" | "PUBLISHED" | "CANCELLED";

export interface EventSessionSpeaker {
  participant: { id: string; name: string; title: string | null; organization: string | null; photoUrl: string | null };
}

/** One talk, workshop or performance in an event's schedule, as the organizer API returns it. */
export interface EventSession {
  id: string;
  title: string;
  description: string | null;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  room: string | null;
  status: EventSessionStatus;
  speakers: EventSessionSpeaker[];
}

export interface EventSessionInput {
  title: string;
  description?: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone?: string;
  room?: string;
  status: EventSessionStatus;
  speakerIds: string[];
}

/** The server pages at most 100; an event's whole schedule fits in one page. */
const PAGE_SIZE = 100;
const key = (eventId: string | undefined) => ["event-sessions", eventId];

export function useEventSessions(eventId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: key(eventId),
    queryFn: () => api.get<{ sessions: EventSession[]; total: number }>(`/api/events/${eventId}/sessions?limit=${PAGE_SIZE}`),
    enabled: !!eventId && enabled,
  });
}

export function useSaveEventSession(eventId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id?: string; data: EventSessionInput }) =>
      id
        ? api.patch<{ session: EventSession }>(`/api/events/${eventId}/sessions/${id}`, data).then((r) => r.session)
        : api.post<{ session: EventSession }>(`/api/events/${eventId}/sessions`, data).then((r) => r.session),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(eventId) }),
  });
}

/** The server never deletes a session: DELETE marks it cancelled. */
export function useCancelEventSession(eventId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/events/${eventId}/sessions/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(eventId) }),
  });
}
