import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { CheckoutQuestion } from "@/lib/checkoutQuestions";

const BASE = "/api/organizer/event-checkout-questions";
const key = (eventId: string | undefined) => ["event-checkout-questions", eventId];

type QuestionList = { questions: CheckoutQuestion[]; answeredOrders: number; max: number };

export function useEventCheckoutQuestions(eventId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: key(eventId),
    queryFn: () => api.get<QuestionList>(`${BASE}?eventId=${eventId}`),
    enabled: !!eventId && enabled,
    retry: false,
  });
}

export function useCheckoutQuestionMutations(eventId: string) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: key(eventId) });
  return {
    create: useMutation({ mutationFn: (data: Record<string, unknown>) => api.post<{ question: CheckoutQuestion }>(BASE, { eventId, ...data }), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) => api.patch<{ question: CheckoutQuestion }>(`${BASE}/${id}`, data), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: string) => api.delete<{ result: "archived" | "deleted" }>(`${BASE}/${id}`), onSuccess: refresh }),
    reorder: useMutation({ mutationFn: (questionIds: string[]) => api.put<{ questions: CheckoutQuestion[] }>(`${BASE}/order`, { eventId, questionIds }), onSuccess: refresh }),
  };
}

export async function downloadCheckoutAnswers(eventId: string): Promise<void> {
  const blob = await api.download(`${BASE}/answers.csv?eventId=${eventId}`);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "checkout-answers.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
