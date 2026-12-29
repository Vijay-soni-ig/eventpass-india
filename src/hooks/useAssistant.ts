import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { AssistantAnswer } from "@/lib/assistantWords";

/** Whether the expo assistant can be offered. It is off until a super admin sets a monthly limit, and when the limit is reached. */
export function useAssistantAvailable() {
  return useQuery({
    queryKey: ["assistant-available"],
    queryFn: () => api.get<{ available: boolean }>("/api/assistant").then((r) => r.available),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function useAskAssistant() {
  return useMutation({
    mutationFn: (input: { question: string; earlier: string[] }) => api.post<AssistantAnswer>("/api/assistant", input),
  });
}
