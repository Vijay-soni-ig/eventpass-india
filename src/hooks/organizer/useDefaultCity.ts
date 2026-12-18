import { useEffect, useRef } from "react";
import { useOrganizerProfile } from "@/hooks/organizer/useOrganizerProfile";

/**
 * Fills an empty city field once with the city the organizer gave at sign-up, so most events start with the right
 * place. Only for India, which is where the city picker starts; later edits (including clearing it) are left alone.
 */
export function useDefaultCity(current: string, apply: (city: string) => void) {
  const { data: organizer } = useOrganizerProfile();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !organizer?.city) return;
    done.current = true;
    if (current) return;
    if (organizer.country && organizer.country.trim().toLowerCase() !== "india") return;
    apply(organizer.city);
    // Runs once when the profile arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizer?.city]);
}
