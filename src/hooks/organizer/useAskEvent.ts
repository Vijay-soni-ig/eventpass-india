import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { AskAnswer } from "@/lib/askEvent";

/** Which AI help this person can use. All of it is off until a super admin sets a monthly limit. */
export function useOrganizerAi() {
  return useQuery({ queryKey: ["organizer-ai"], queryFn: () => api.get<{ expoDraft: boolean; ask: boolean }>("/api/organizer/ai"), retry: false, staleTime: 60_000 });
}

/** A new question, or the event picked for the last one (that does not use the AI again). */
export type AskInput = { question: string; earlier?: string } | { question: string; choice: unknown; event: string };

export function useAskEvent() {
  return useMutation({
    mutationFn: (input: AskInput) =>
      "choice" in input
        ? api.post<AskAnswer>("/api/organizer/ai/ask/event", { choice: input.choice, event: input.event })
        : api.post<AskAnswer>("/api/organizer/ai/ask", input),
  });
}
