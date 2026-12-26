import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface DirectoryBusiness {
  id: string;
  companyName: string;
  logoUrl: string | null;
  website: string | null;
  businessType: string | null;
  directoryTagline: string | null;
  directoryCity: string | null;
  /** What they exhibit, comma separated. */
  products?: string | null;
  /** A paid Featured spot is running for this business. */
  featured?: boolean;
}

export interface DirectoryEvent {
  id: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  city: string | null;
}

export function useExhibitorDirectory(params: { q: string; city: string; page: number }) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.city) qs.set("city", params.city);
  qs.set("page", String(params.page));
  return useQuery({
    queryKey: ["exhibitor-directory", params],
    queryFn: () => api.get<{ businesses: DirectoryBusiness[]; total: number; page: number; pageSize: number }>(`/api/public/exhibitor-directory?${qs}`),
    placeholderData: (previous) => previous,
  });
}

export function useDirectoryExhibitor(id: string | undefined) {
  return useQuery({
    queryKey: ["exhibitor-directory", id],
    queryFn: () => api.get<{ business: DirectoryBusiness; events: DirectoryEvent[] }>(`/api/public/exhibitor-directory/${id}`),
    enabled: !!id,
    retry: false,
  });
}
