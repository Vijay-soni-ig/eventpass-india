import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Stall } from "@/types/exhibitor";
import type { ParticipationStatus } from "@/hooks/exhibitor/useParticipations";

export interface ExhibitionExhibitor {
  id: string;
  exhibitionId: string;
  exhibitorBusinessId: string;
  status: ParticipationStatus;
  boothNumber: string | null;
  reviewNote?: string | null;
  invitedAt: string;
  confirmedAt: string | null;
  createdAt: string;
  business?: {
    id: string;
    companyName: string | null;
    businessType?: string | null;
    website?: string | null;
    logoUrl?: string | null;
    kycStatus?: "pending" | "verified";
  };
  stalls?: Stall[];
}

export function useExhibitionExhibitors(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["exhibition-exhibitors", exhibitionId],
    queryFn: () =>
      api
        .get<{ participants: ExhibitionExhibitor[] }>(`/api/exhibitions/${exhibitionId}/exhibitors`)
        .then((r) => r.participants),
    enabled: !!exhibitionId,
  });
}

export function useReviewApplication(exhibitionId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ participantId, status, reviewNote }: { participantId: string; status: "approved" | "rejected"; reviewNote?: string }) =>
      api
        .patch<{ participant: ExhibitionExhibitor }>(`/api/exhibitions/${exhibitionId}/exhibitors/${participantId}`, {
          status,
          ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
        })
        .then((r) => r.participant),
    // Reconcile the list after both success and conflict: another organizer
    // may have reviewed the same application while this request was in flight.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibition-exhibitors", exhibitionId] });
      // The organizer's all-exhibitions Exhibitors page lists the same application.
      queryClient.invalidateQueries({ queryKey: ["organizer-exhibitors-overview"] });
    },
  });
}

/** Organizer opt-in: approve KYC-verified exhibitors automatically when they apply. */
export function useSetAutoApproval(exhibitionId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      api.patch<{ exhibition: { id: string; autoApproveVerifiedExhibitors: boolean } }>(`/api/exhibitions/${exhibitionId}/exhibitor-auto-approval`, { enabled }).then((r) => r.exhibition),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}
