import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { CatalogCity } from "@/lib/cityMatch";

/** Active city catalogue for the landmark tiles. A failure is non-fatal: tiles fall back to the branded placeholder. */
export function usePublicCities() {
  return useQuery({
    queryKey: ["public-cities"],
    queryFn: () => api.get<{ cities: CatalogCity[] }>("/api/public/cities").then((r) => r.cities),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
