import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { LivePlansResponse } from "@/lib/livePlans";

/** Live plan prices, limits and add-on rates. While loading, or if it fails, callers show the written list in planCatalogue.ts. */
export function usePublicPlans() {
  return useQuery({
    queryKey: ["public-plans"],
    queryFn: () => api.get<LivePlansResponse>("/api/pricing/plans"),
    staleTime: 60_000,
    retry: 1,
  });
}
