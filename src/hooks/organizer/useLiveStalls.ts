import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { LiveStall } from "@/lib/liveMap";

/** How often the live map re-reads stall activity while the tab is open. */
export const LIVE_REFRESH_MS = 15_000;

/** Every stall of an exhibition with who has it and when it last changed. Refreshes by itself. */
export function useLiveStalls(exhibitionId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["exhibitions", exhibitionId, "live-stalls"],
    queryFn: () => api.get<{ stalls: LiveStall[]; asOf: string }>(`/api/exhibitions/${exhibitionId}/live-stalls`),
    enabled: !!exhibitionId && enabled,
    refetchInterval: LIVE_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}
