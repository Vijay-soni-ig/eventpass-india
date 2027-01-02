import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/apiClient";

export type UserType = "visitor" | "exhibitor" | "organizer" | "team";
export type UserStatus = "active" | "unconfirmed" | "guest" | "suspended";

export interface PlatformUserRow {
  id: string;
  fullName: string | null;
  email: string;
  phone: string | null;
  type: UserType;
  status: UserStatus;
  ticketsCount: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PlatformUsersPage {
  users: PlatformUserRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<"all" | UserType, number>;
  newThisWeek: number;
}

export interface PlatformUser extends PlatformUserRow {
  suspendedReason: string | null;
  suspendedAt: string | null;
  emailVerifiedAt: string | null;
  termsAcceptedAt: string | null;
  twoStepOn: boolean;
  signupMethod: string | null;
  totalSpent: number;
  hasOrders: boolean;
  workspaces: { kind: "organizer" | "exhibitor"; id: string; name: string | null; owner: boolean }[];
  activity: { id: string; action: string; createdAt: string; method: string | null; ip: string | null; by: string | null }[];
}

export const USER_TYPE_LABEL: Record<UserType, string> = { visitor: "Visitor", exhibitor: "Exhibitor", organizer: "Organizer", team: "Admin team" };

/** The badge for each status: its colour (a StatusBadge status) and its words. */
export const USER_STATUS: Record<UserStatus, { badge: string; label: string }> = {
  active: { badge: "active", label: "Active" },
  unconfirmed: { badge: "pending", label: "Email not confirmed" },
  guest: { badge: "invited", label: "Guest" },
  suspended: { badge: "suspended", label: "Suspended" },
};

/** One page of people with the count for each role. `filters` holds search, type, status, joined, tickets and page. */
export function usePlatformUsers(filters: URLSearchParams) {
  const qs = filters.toString();
  return useQuery({
    queryKey: ["platform-users", qs],
    queryFn: () => api.get<PlatformUsersPage>(`/api/platform/users${qs ? `?${qs}` : ""}`),
    placeholderData: (previous) => previous,
  });
}

export function usePlatformUser(id: string | undefined) {
  return useQuery({
    queryKey: ["platform-user", id],
    queryFn: () => api.get<{ user: PlatformUser }>(`/api/platform/users/${id}`).then((r) => r.user),
    enabled: !!id,
  });
}

export type UserChange = { action: "suspend"; reason: string } | { action: "reactivate" } | { action: "log-out" } | { action: "password-link" };

export function useChangePlatformUser(id: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: UserChange) =>
      change.action === "suspend" ? api.patch(`/api/platform/users/${id}/suspend`, { suspended: true, reason: change.reason })
        : change.action === "reactivate" ? api.patch(`/api/platform/users/${id}/suspend`, { suspended: false })
        : api.post(`/api/platform/users/${id}/${change.action}`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform-users"] });
      queryClient.invalidateQueries({ queryKey: ["platform-user", id] });
      queryClient.invalidateQueries({ queryKey: ["platform-visitors"] });
      queryClient.invalidateQueries({ queryKey: ["platform-visitor", id] });
    },
  });
}

/** What the signed-in admin may do on the users screens. The API is what enforces it. */
export function useUsersAccess() {
  const { user } = useAuth();
  const full = user?.platformRole === "super_admin";
  const level = user?.platformAccess?.users;
  return { canExport: full, canView: full || level === "view" || level === "manage", canChange: (type: UserType) => full || (level === "manage" && type !== "team") };
}
