import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Permission } from "@/lib/permissions";

export type OrganizerRole = "owner" | "admin" | "operations" | "finance" | "marketing" | "scanner";
export type OrganizerMembershipStatus = "active" | "invited";

export interface OrganizerMembership {
  id: string;
  organizerId: string;
  userId: string | null;
  invitedEmail: string | null;
  role: OrganizerRole;
  customPermissions?: Permission[] | null;
  status: OrganizerMembershipStatus;
  /** When a pending invitation stops working. */
  invitationExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** The joined user, on the team list. */
  user?: { fullName: string | null; email: string } | null;
}

export function useOrganizerMembers(organizerId: string | undefined) {
  return useQuery({
    queryKey: ["organizer-members", organizerId],
    queryFn: () =>
      api.get<{ members: OrganizerMembership[] }>(`/api/organizer-members/${organizerId}`).then((r) => r.members),
    enabled: !!organizerId,
  });
}

export function useInviteOrganizerMember(organizerId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { invitedEmail: string; role: OrganizerRole; permissions?: Permission[] | null }) =>
      api
        .post<{ member: OrganizerMembership }>(`/api/organizer-members/${organizerId}`, data)
        .then((r) => r.member),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["organizer-members", organizerId] }),
  });
}

export function useUpdateOrganizerMember(organizerId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; role?: OrganizerRole; status?: OrganizerMembershipStatus; permissions?: Permission[] | null }) =>
      api.patch<{ member: OrganizerMembership }>(`/api/organizer-members/member/${id}`, data).then((r) => r.member),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["organizer-members", organizerId] }),
  });
}

export function useRemoveOrganizerMember(organizerId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/organizer-members/member/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["organizer-members", organizerId] }),
  });
}

/** Sends a pending invitation again with a new link and a fresh 7-day expiry. */
export function useResendOrganizerInvitation(organizerId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<{ member: OrganizerMembership }>(`/api/organizer-members/${organizerId}/member/${id}/resend`, {}).then((r) => r.member),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["organizer-members", organizerId] }),
  });
}
