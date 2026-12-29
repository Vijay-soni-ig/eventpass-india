import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface DirectoryBusiness {
  id: string;
  companyName: string;
  logoUrl: string | null;
  brochureUrl: string | null;
  website: string | null;
  businessType: string | null;
  directoryTagline: string | null;
  directoryCity: string | null;
  /** What they exhibit, comma separated. */
  products?: string | null;
  /** A paid Featured spot is running for this business. */
  featured?: boolean;
  /** Only on their own page. */
  followerCount?: number;
}

export interface DirectoryEvent {
  id: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  city: string | null;
  venue: string | null;
  /** Their stalls there. */
  stalls: string[];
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
    queryFn: () => api.get<{ business: DirectoryBusiness; events: DirectoryEvent[]; pastEvents: DirectoryEvent[] }>(`/api/public/exhibitor-directory/${id}`),
    enabled: !!id,
    retry: false,
  });
}

export interface FollowedExhibitor { id: string; companyName: string; logoUrl: string | null; directoryCity: string | null; businessType: string | null; followerCount: number }

export function useFollowedExhibitors() {
  return useQuery({
    queryKey: ["exhibitors-following"],
    queryFn: () => api.get<{ exhibitors: FollowedExhibitor[] }>("/api/exhibitor-follows/mine").then((r) => r.exhibitors),
    retry: 1,
  });
}

interface FollowState { following: boolean; followerCount: number }

export function useExhibitorFollow(id: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const key = ["exhibitor-follow", id];
  const state = useQuery({ queryKey: key, queryFn: () => api.get<FollowState>(`/api/exhibitor-follows/${id}`), enabled, retry: 1 });
  const change = useMutation({
    mutationFn: (follow: boolean) => (follow ? api.post<FollowState>(`/api/exhibitor-follows/${id}`) : api.delete<FollowState>(`/api/exhibitor-follows/${id}`)),
    onSuccess: (next) => queryClient.setQueryData(key, next),
  });
  return { state: state.data, change };
}
