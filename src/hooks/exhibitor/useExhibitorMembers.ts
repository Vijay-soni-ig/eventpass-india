import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Permission } from "@/lib/permissions";
import type { Business } from "@/types/exhibitor";

export type ExhibitorRole = "owner" | "admin" | "staff";
export type ExhibitorMembershipStatus = "active" | "invited";

export interface ExhibitorMembership {
  id: string;
  exhibitorBusinessId: string;
  userId: string | null;
  invitedEmail: string | null;
  role: ExhibitorRole;
  customPermissions?: Permission[] | null;
  status: ExhibitorMembershipStatus;
  invitationExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The joined user, on the team list. */
  user?: { fullName: string | null; email: string } | null;
}

export interface MyExhibitorBusinessMembership {
  id: string;
  exhibitorBusinessId: string;
  role: ExhibitorRole;
  status: ExhibitorMembershipStatus;
  business: { id: string; companyName: string | null; suspended: boolean; kycWorkflowStatus?: Business["kycWorkflowStatus"] };
}

export function useMyExhibitorBusinesses(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["my-exhibitor-businesses"],
    queryFn: () =>
      api
        .get<{ memberships: MyExhibitorBusinessMembership[] }>("/api/exhibitor-members")
        .then((r) => r.memberships.filter((membership) => membership.status === "active" && !membership.business.suspended)),
    enabled: options.enabled ?? true,
  });
}

export function useExhibitorMembers(exhibitorBusinessId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["exhibitor-members", exhibitorBusinessId],
    queryFn: () =>
      api
        .get<{ members: ExhibitorMembership[] }>(`/api/exhibitor-members/${exhibitorBusinessId}`)
        .then((r) => r.members),
    enabled: !!exhibitorBusinessId && enabled,
  });
}

// Phase 21D: this file previously exposed only the read-only lookup above
// (used by EventLeadDetail.tsx's "assign to" dropdown). The exhibitor Team page
// (TeamRoles.tsx) was wired to an entirely different, legacy V1
// TeamMember/`/api/team-members` system instead of this real, tenant-
// isolated ExhibitorMembership one — these mutations complete this hook so
// that page can be rewired to the real system, mirroring
// hooks/organizer/useOrganizerMembers.ts's shape exactly.

export function useInviteExhibitorMember(exhibitorBusinessId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { invitedEmail: string; role: ExhibitorRole; permissions?: Permission[] | null }) =>
      api
        .post<{ member: ExhibitorMembership }>(`/api/exhibitor-members/${exhibitorBusinessId}`, data)
        .then((r) => r.member),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exhibitor-members", exhibitorBusinessId] }),
  });
}

export function useResendExhibitorInvitation(exhibitorBusinessId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api
        .post<{ member: ExhibitorMembership }>(`/api/exhibitor-members/${exhibitorBusinessId}/member/${id}/resend`, {})
        .then((r) => r.member),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exhibitor-members", exhibitorBusinessId] }),
  });
}

export function useUpdateExhibitorMember(exhibitorBusinessId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; role?: ExhibitorRole; status?: ExhibitorMembershipStatus; permissions?: Permission[] | null }) =>
      api.patch<{ member: ExhibitorMembership }>(`/api/exhibitor-members/member/${id}`, data).then((r) => r.member),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exhibitor-members", exhibitorBusinessId] }),
  });
}

export function useRemoveExhibitorMember(exhibitorBusinessId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/exhibitor-members/member/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exhibitor-members", exhibitorBusinessId] }),
  });
}
