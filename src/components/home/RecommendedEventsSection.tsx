import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/apiClient";
import { Rail } from "@/components/home/Rail";
import { Button } from "@/components/ui/button";
import { InterestsDialog } from "@/components/account/InterestsDialog";
import { useAuth } from "@/hooks/useAuth";
import { EventPosterCard } from "@/components/home/EventPosterCard";
import { useCity } from "@/hooks/useCityContext";
import { getPersonalizationSessionId, trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import type { Exhibition } from "@/types/exhibitor";

interface RecommendationResponse { items: Exhibition[]; personalized: boolean; reason: string | null; city: string | null; }

export function RecommendedEventsSection() {
  const { city } = useCity();
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [data, setData] = useState<RecommendationResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const query = new URLSearchParams({ limit: "8" });
    if (city) query.set("city", city);
    query.set("sessionId", getPersonalizationSessionId());
    api.get<RecommendationResponse>("/api/personalization/recommendations?" + query.toString())
      .then((next) => { if (!cancelled) setData(next); })
      .catch(() => { if (!cancelled) setData(null); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [city]);

  useEffect(() => {
    if (!data?.items?.length) return;
    data.items.forEach((event, position) => {
      if (!event.eventId) return;
      void trackPersonalizationInteraction({
        eventId: event.eventId,
        type: "RECOMMENDATION_IMPRESSION",
        metadata: { source: "recommendation", position: position + 1 },
      });
    });
  }, [data]);

  // Without anything learnt from the visitor this would only repeat the other rows.
  if (loading || !data?.items?.length || !data.personalized) return null;

  const heading = "Events you may like";
  const subtitle = data.reason ?? undefined;

  const hide = (event: Exhibition, position: number) => {
    if (event.eventId) void trackPersonalizationInteraction({ eventId: event.eventId, type: "RECOMMENDATION_NOT_INTERESTED", metadata: { source: "recommendation", position: position + 1 } });
    setData((current) => (current ? { ...current, items: current.items.filter((item) => item.eventId !== event.eventId) } : current));
    // Someone signed in finds it again under My interests, Not for me.
    if (user && event.eventId) {
      void api.post(`/api/event-interests/${event.eventId}`, { choice: "NOT_FOR_ME" })
        .then(() => toast("We won't suggest it again. Find it in My interests."))
        .catch(() => undefined);
    }
  };

  return (
    <Rail
      id="recommended-events"
      title={
        <span className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" /> {heading}
        </span>
      }
      subtitle={subtitle}
      seeAllTo="/events"
      actions={user ? <><Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>What I look for</Button><InterestsDialog open={editing} onOpenChange={setEditing} /></> : undefined}
    >
      {data.items.map((event, position) => (
        <EventPosterCard
          key={event.eventId ?? event.id}
          exhibition={event}
          onPrimaryClick={() => {
            if (event.eventId) void trackPersonalizationInteraction({ eventId: event.eventId, type: "CLICK", metadata: { source: "recommendation", position: position + 1 } });
          }}
          onHide={() => hide(event, position)}
        />
      ))}
    </Rail>
  );
}
