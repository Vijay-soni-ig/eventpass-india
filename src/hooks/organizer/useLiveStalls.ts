import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { LiveStall, StallPulse } from "@/lib/liveMap";

/** How often the live map re-reads stall activity while the tab is open. */
export const LIVE_REFRESH_MS = 15_000;

/** Every stall of an exhibition with who has it and when it last changed. Refreshes by itself unless `refresh` is off. */
export function useLiveStalls(exhibitionId: string | undefined, enabled = true, refresh = true) {
  return useQuery({
    queryKey: ["exhibitions", exhibitionId, "live-stalls"],
    queryFn: () => api.get<{ stalls: LiveStall[]; asOf: string }>(`/api/exhibitions/${exhibitionId}/live-stalls`),
    enabled: !!exhibitionId && enabled,
    refetchInterval: refresh ? LIVE_REFRESH_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

/** Lead scans per stall in the last 15 and 60 minutes (the live hall pulse). Refreshes like the live stalls. */
export function useLiveLeads(exhibitionId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["exhibitions", exhibitionId, "live-leads"],
    queryFn: () => api.get<{ stalls: StallPulse[]; asOf: string }>(`/api/exhibitions/${exhibitionId}/live-leads`),
    enabled: !!exhibitionId && enabled,
    refetchInterval: LIVE_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}
