import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { StallPlanSettings, StallSchedule } from "@/lib/stallPlan";

export interface OrganizerStallPlan {
  /** False while ExhibitTix has payment plans switched off for everybody. */
  available: boolean;
  startsOn: string | null;
  today: string;
  plan: StallPlanSettings | null;
  /** Why exhibitors are not offered the plan although it is on. */
  problem: string | null;
  schedules: Array<StallSchedule & { stallCode: string | null; companyName: string }>;
}

const key = (exhibitionId: string) => ["exhibitions", exhibitionId, "payment-plan"];

export function useOrganizerStallPlan(exhibitionId: string) {
  return useQuery({ queryKey: key(exhibitionId), queryFn: () => api.get<OrganizerStallPlan>(`/api/exhibitions/${exhibitionId}/payment-plan`) });
}

export function useSaveStallPlan(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (plan: StallPlanSettings) => api.put(`/api/exhibitions/${exhibitionId}/payment-plan`, plan),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(exhibitionId) }),
  });
}

/** Gives one exhibitor another date for a part that is still due. */
export function useMoveInstalment(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ scheduleId, instalmentId, dueOn }: { scheduleId: string; instalmentId: string; dueOn: string }) =>
      api.patch(`/api/exhibitions/${exhibitionId}/payment-plans/${scheduleId}/instalments/${instalmentId}`, { dueOn }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(exhibitionId) }),
  });
}
