import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type AdminRole = "super_admin" | "support" | "finance";

export type AccessLevel = "none" | "view" | "manage";
export type PlatformPermissions = Record<string, "view" | "manage">;
export interface PlatformPermissionOptions {
  areas: Array<{ key: string; label: string; canManage: boolean }>;
  roles: Record<"support" | "finance", Record<string, AccessLevel>>;
}

export const ROLE_LABEL: Record<AdminRole, string> = { super_admin: "Full administrator", support: "Support", finance: "Finance" };
export const ROLE_HELP: Record<AdminRole, string> = {
  super_admin: "Everything, including settings, money and admin accounts.",
  support: "Reads most of the admin area and works support tickets. No money, settings or admin accounts.",
  finance: "Reads most of the admin area and handles refunds, payouts and money problems. No settings, support or admin accounts.",
};

export interface PlatformAdminRow {
  id: string;
  email: string;
  fullName: string | null;
  role: AdminRole;
  /** Staff only: the level per admin area. */
  access: Record<string, AccessLevel> | null;
  /** True when their access differs from their role's own. */
  custom: boolean;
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

export function usePlatformPermissionOptions() {
  return useQuery({ queryKey: ["platform-admin-permission-options"], queryFn: () => api.get<PlatformPermissionOptions>("/api/platform/admins/permission-options"), staleTime: 5 * 60_000 });
}

export function useGrantAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; password: string; reason: string; role: AdminRole; permissions?: PlatformPermissions }) => api.post<{ id: string }>("/api/platform/admins", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useChangeAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, ...body }: { id: string; action: "remove" | "reset-2fa" | "role"; password: string; reason: string; role?: AdminRole; permissions?: PlatformPermissions }) =>
      api.post<{ ok: boolean }>(`/api/platform/admins/${id}/${action === "remove" ? "remove" : action === "role" ? "role" : "reset-2fa"}`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
