import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

/** The Google OAuth client id the server is configured with, or null when Google sign-in is switched off. */
export function useGoogleClientId() {
  return useQuery({
    queryKey: ["google-client-id"],
    queryFn: () => api.get<{ clientId: string | null }>("/api/auth/google/config").then((r) => r.clientId),
    staleTime: Infinity,
    retry: 1,
  });
}
