import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

/** Text a Super Admin wrote to replace a built-in legal page. `body` is null when the built-in page should show. */
export function useSitePage(slug: string | undefined) {
  return useQuery({
    queryKey: ["site-page", slug],
    enabled: !!slug,
    staleTime: 60_000,
    retry: false,
    queryFn: () => api.get<{ body: string | null; updatedAt: string | null }>(`/api/public/site-pages/${slug}`),
  });
}
