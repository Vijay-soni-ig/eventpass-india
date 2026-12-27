import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAllEvents } from "@/hooks/useEvents";
import { CHECK_IN_EVENT_KEY, defaultCheckInEventId } from "@/lib/checkInEvent";

/**
 * The event a counter or a door is working for: the one in the link, else the one this device used last, else today's.
 * An event in the link that isn't in the list (a draft, or one without the feature) is still opened, so that the page
 * can say what is wrong with it instead of quietly showing another event.
 */
export function useWorkingEvent(moduleType: "TICKETING" | "CHECK_IN") {
  const query = useAllEvents({ status: "PUBLISHED", archived: false });
  const events = useMemo(
    () => (query.data?.events ?? []).filter((event) => event.moduleEnablements?.some((module) => module.moduleType === moduleType && module.enabled) ?? true),
    [moduleType, query.data],
  );
  const [params, setParams] = useSearchParams();
  const linked = params.get("eventId") ?? "";
  const [remembered] = useState(() => { try { return localStorage.getItem(CHECK_IN_EVENT_KEY); } catch { return null; } });
  const eventId = linked || (events.length > 0 ? defaultCheckInEventId(events, { remembered, today: new Date().toISOString() }) : "");
  useEffect(() => {
    if (eventId) try { localStorage.setItem(CHECK_IN_EVENT_KEY, eventId); } catch { /* storage unavailable */ }
  }, [eventId]);
  const choose = (id: string) => setParams((current) => { current.set("eventId", id); return current; }, { replace: true });
  return { events, eventId, choose, isLoading: query.isLoading, isError: query.isError, refetch: query.refetch };
}
