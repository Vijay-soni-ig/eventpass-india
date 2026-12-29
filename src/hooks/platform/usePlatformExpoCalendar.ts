import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type ExpoView = "published" | "draft" | "due" | "ended" | "archived";

export interface PlatformExpo {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string;
  venue: string | null;
  city: string;
  state: string | null;
  organizerName: string | null;
  summary: string | null;
  officialUrl: string;
  sourceUrl: string;
  checkedAt: string;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  category: { id: string; name: string } | null;
  event: { id: string; title: string; status: string } | null;
}

export type PlatformExpoInput = Pick<PlatformExpo, "name" | "startDate" | "endDate" | "venue" | "city" | "state" | "organizerName" | "summary" | "officialUrl" | "sourceUrl"> & { categoryId: string | null };

export interface PlatformExpoList {
  listings: PlatformExpo[];
  total: number;
  page: number;
  pageSize: number;
  counts: { published: number; draft: number; due: number };
  /** Researched expos that have not been added yet. */
  starterCount: number;
}

const BASE = "/api/platform/expo-calendar";

export function usePlatformExpos(filters: { view: ExpoView; search: string; page: number }) {
  const params = new URLSearchParams({ view: filters.view, page: String(filters.page) });
  if (filters.search) params.set("search", filters.search);
  return useQuery({ queryKey: ["platform-expos", filters], queryFn: () => api.get<PlatformExpoList>(`${BASE}?${params.toString()}`), placeholderData: (previous) => previous });
}

export function useExpoMutations() {
  const client = useQueryClient();
  const onSuccess = () => {
    void client.invalidateQueries({ queryKey: ["platform-expos"] });
    void client.invalidateQueries({ queryKey: ["expo-calendar"] });
  };
  return {
    create: useMutation({ mutationFn: (data: PlatformExpoInput) => api.post<{ listing: PlatformExpo }>(BASE, data), onSuccess }),
    update: useMutation({
      mutationFn: ({ id, ...data }: Partial<PlatformExpoInput> & { id: string; status?: PlatformExpo["status"]; checkedToday?: true; eventId?: string | null }) => api.patch<{ listing: PlatformExpo }>(`${BASE}/${id}`, data),
      onSuccess,
    }),
    addStarterList: useMutation({ mutationFn: () => api.post<{ added: number }>(`${BASE}/starter-list`, {}), onSuccess }),
  };
}
