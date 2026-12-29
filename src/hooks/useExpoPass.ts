import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/apiClient";

export interface MyExpoPass {
  event: { id: string; title: string; startDate: string | null; endDate: string | null };
  ticketId: string;
  day: "BEFORE" | "TODAY" | "OVER";
  /** Their ticket was scanned at the entrance. */
  entered: boolean;
  progress: { stalls: number; invites: number; total: number; needed: number; unlocked: boolean };
  inviteCode: string;
  maxInviteStamps: number;
  stamps: Array<{ exhibitorBusinessId: string; companyName: string | null; logoUrl: string | null; at: string }>;
  offers: Array<{ id: string; title: string; details: string | null; left: number | null; used: boolean; companyName: string | null; stallCodes: string[] }>;
}

/** The visitor's own pass. A 404 means this event has none, or they hold no ticket: nothing is shown then. */
export function useMyExpoPass(eventId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["expo-pass", eventId],
    queryFn: () => api.get<MyExpoPass>(`/api/expo-pass/${eventId}`),
    enabled: enabled && !!eventId,
    refetchOnWindowFocus: "always",
    retry: (failures, problem) => failures < 2 && !(problem instanceof ApiError && problem.status === 404),
  });
}
