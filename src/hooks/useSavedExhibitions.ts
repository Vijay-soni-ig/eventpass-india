import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Exhibition } from "@/types/exhibitor";

// Phase 23.3 — event save/unsave, mirroring usePublicOrganizer.ts's
// follow/unfollow hooks exactly (same query-key + setQueryData-on-success
// shape), applied to the new SavedExhibition model.
const PUBLIC_QUERY_OPTIONS = { retry: 1, retryDelay: 500 } as const;

interface SaveState {
  saved: boolean;
}

const savedIdsKey = (userId: string | undefined) => ["saved-exhibition-ids", userId];

/** Whether the visitor saved this event. Every save button on a page reads the same one answer. */
export function useSaveState(exhibitionId: string | undefined, userId: string | undefined) {
  return useQuery({
    queryKey: savedIdsKey(userId),
    queryFn: () => api.get<{ ids: string[] }>("/api/saved-exhibitions/ids").then((r) => r.ids),
    select: (ids): SaveState => ({ saved: !!exhibitionId && ids.includes(exhibitionId) }),
    enabled: !!userId && !!exhibitionId,
    staleTime: 60_000,
    ...PUBLIC_QUERY_OPTIONS,
  });
}

export function useSaveExhibition(exhibitionId: string | undefined, userId: string | undefined) {
  const queryClient = useQueryClient();
  const key = savedIdsKey(userId);
  const settle = ({ saved }: SaveState) => {
    queryClient.setQueryData<string[]>(key, (ids) => {
      const others = (ids ?? []).filter((id) => id !== exhibitionId);
      return saved && exhibitionId ? [exhibitionId, ...others] : others;
    });
    // Also covers a tap before the first answer had arrived.
    queryClient.invalidateQueries({ queryKey: key });
    queryClient.invalidateQueries({ queryKey: ["saved-exhibitions-list"] });
  };
  const save = useMutation({ mutationFn: () => api.post<SaveState>(`/api/saved-exhibitions/${exhibitionId}`), onSuccess: settle });
  const unsave = useMutation({ mutationFn: () => api.delete<SaveState>(`/api/saved-exhibitions/${exhibitionId}`), onSuccess: settle });
  return { save, unsave };
}

export interface SavedExhibitionEntry {
  id: string;
  createdAt: string;
  available: boolean;
  exhibition: Partial<Exhibition> & { id: string };
}

interface SavedExhibitionsPage {
  items: SavedExhibitionEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export function useSavedExhibitionsList(page: number) {
  return useQuery({
    queryKey: ["saved-exhibitions-list", page],
    queryFn: () => api.get<SavedExhibitionsPage>(`/api/saved-exhibitions?page=${page}&limit=20`),
    ...PUBLIC_QUERY_OPTIONS,
  });
}
