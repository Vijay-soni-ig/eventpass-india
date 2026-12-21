import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface PlatformAdminRow {
  id: string;
  email: string;
  fullName: string | null;
  suspended: boolean;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  createdAt: string;
  isYou: boolean;
}

const KEY = ["platform-admins"];

export function usePlatformAdminList() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<{ admins: PlatformAdminRow[] }>("/api/platform/admins").then((r) => r.admins) });
}

export function useGrantAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; password: string; reason: string }) => api.post<{ id: string }>("/api/platform/admins", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useChangeAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, ...body }: { id: string; action: "remove" | "reset-2fa"; password: string; reason: string }) =>
      action === "remove"
        ? api.post<{ ok: boolean }>(`/api/platform/admins/${id}/remove`, body)
        : api.post<{ ok: boolean }>(`/api/platform/admins/${id}/reset-2fa`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
