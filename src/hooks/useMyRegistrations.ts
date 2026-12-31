import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export type MyRegistration = {
  id: string;
  status: "PENDING" | "CONFIRMED" | "CANCELLED" | "WAITLISTED";
  registeredAt: string;
  event: { id: string; title: string; startDate: string | null; endDate: string | null; venue: string | null; city: string | null; onlineJoinUrl?: string | null };
};

/** The signed-in person's event registrations, shared by My tickets, the event page and the registration form. */
export function useMyRegistrations(enabled = true) {
  return useQuery({
    queryKey: ["my-registrations"],
    queryFn: () => api.get<{ registrations: MyRegistration[] }>("/api/registrations/mine"),
    enabled,
  });
}
