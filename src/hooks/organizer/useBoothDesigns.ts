import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { BoothDesign } from "@/lib/boothDesign";

export interface SentBoothDesign extends BoothDesign {
  participationId: string;
  companyName: string | null;
  logoUrl: string | null;
  stalls: Array<{ id: string; code: string | null; stallType: string | null; size: string | null; features: string[] }>;
}

export function useBoothDesigns(exhibitionId: string) {
  return useQuery({
    queryKey: ["booth-designs", exhibitionId],
    queryFn: () => api.get<{ boothDesigns: SentBoothDesign[] }>(`/api/exhibitions/${exhibitionId}/booth-designs`).then((r) => r.boothDesigns),
  });
}

/** The first two answer a design that waits; the last one takes out what visitors see now. */
export type BoothDecision = "approved" | "changes_requested" | "taken_out";

export function useReviewBoothDesign(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ participationId, ...decision }: { participationId: string; version: number; decision: BoothDecision; note?: string }) =>
      api.patch<{ boothDesign: BoothDesign }>(`/api/exhibitions/${exhibitionId}/booth-designs/${participationId}`, decision),
    // After a conflict too: the exhibitor or a colleague was faster, and the list shows what is true now.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["booth-designs", exhibitionId] }),
  });
}
