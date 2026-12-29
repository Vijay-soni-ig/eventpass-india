import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { nextLook, type SaleLineState } from "@/lib/saleLine";

export type SaleLineKind = "tickets" | "stalls";
const key = (kind: SaleLineKind, id: string | undefined) => ["sale-line", kind, id];

/**
 * A place in the waiting line of a busy sale: for tickets by event, for stalls by the exhibitor's booking. Asking keeps
 * the place, so it goes on in the background too.
 */
export function useSaleLine(kind: SaleLineKind, id: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: key(kind, id),
    queryFn: () => api.post<SaleLineState>(`/api/sale-line/${kind}/${id}`, {}),
    enabled: enabled && !!id,
    // Never an answer from an earlier visit: a turn may be over since.
    gcTime: 0,
    refetchInterval: ({ state }) => (state.data ? nextLook(state.data) : state.error ? 10_000 : false),
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
  });
  const state = query.data?.state;
  const waited = useRef(false);
  if (state === "waiting") waited.current = true;
  // People look away while they wait: the phone buzzes and the tab says it.
  useEffect(() => {
    if (state !== "in" || !waited.current) return;
    navigator.vibrate?.(200);
    const title = document.title;
    document.title = "It's your turn";
    const restore = window.setTimeout(() => { document.title = title; }, 60_000);
    return () => { window.clearTimeout(restore); document.title = title; };
  }, [state]);

  return {
    line: enabled ? query.data : undefined,
    loading: enabled && query.isPending && !query.isError,
    /** They stood in line on this page, so they are told that it is their turn. */
    waited: waited.current,
    lookAgain: () => queryClient.invalidateQueries({ queryKey: key(kind, id) }),
    /** Takes a new place at the end after a missed turn. */
    joinAgain: async () => { queryClient.setQueryData(key(kind, id), await api.post<SaleLineState>(`/api/sale-line/${kind}/${id}`, { again: true })); },
  };
}
