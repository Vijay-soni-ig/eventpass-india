import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { BoothDesign, BoothDesignForm } from "@/lib/boothDesign";

export interface BoothCompany {
  companyName: string | null;
  logoUrl: string | null;
  brandPrimaryColor: string | null;
  brandSecondaryColor: string | null;
}

interface BoothDesignAnswer {
  boothDesign: BoothDesign | null;
  /** The business that holds this booking: its name, logo and colours are what a new design starts from. */
  company: BoothCompany;
}

const boothPath = (participationId: string) => `/api/exhibitor/participations/${participationId}/booth-design`;
const boothKey = (participationId: string | undefined) => ["participations", participationId, "booth-design"];

export function useBoothDesign(participationId: string | undefined) {
  return useQuery({
    queryKey: boothKey(participationId),
    queryFn: () => api.get<BoothDesignAnswer>(boothPath(participationId!)),
    enabled: !!participationId,
  });
}

/** Sends the design to the organizer, or with null goes back to a plain stall. */
export function useSaveBoothDesign(participationId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (design: BoothDesignForm | null) =>
      (design ? api.put<{ boothDesign: BoothDesign | null }>(boothPath(participationId!), design) : api.delete<{ boothDesign: BoothDesign | null }>(boothPath(participationId!))).then((r) => r.boothDesign),
    onSuccess: (boothDesign) => {
      queryClient.setQueryData<BoothDesignAnswer>(boothKey(participationId), (old) => (old ? { ...old, boothDesign } : old));
      // The hall map of this booking may show it.
      void queryClient.invalidateQueries({ queryKey: ["participations", participationId] });
    },
  });
}
