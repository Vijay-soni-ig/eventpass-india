import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/apiClient";
import { Rail } from "@/components/home/Rail";
import { VisitorPersonalizationPreferences } from "@/components/home/VisitorPersonalizationPreferences";
import { EventPosterCard } from "@/components/home/EventPosterCard";
import { useCity } from "@/hooks/useCityContext";
import { getPersonalizationSessionId, trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import type { Exhibition } from "@/types/exhibitor";

interface RecommendationResponse { items: Exhibition[]; personalized: boolean; reason: string | null; city: string | null; }

export function RecommendedEventsSection() {
  const { city } = useCity();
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

  if (loading || !data?.items?.length) return null;

  const heading = data.personalized ? "Events you may like" : data.city ? "Recommended events near " + data.city : "Recommended for you";
  const subtitle = data.reason ?? undefined;

  const hide = (event: Exhibition, position: number) => {
    if (event.eventId) void trackPersonalizationInteraction({ eventId: event.eventId, type: "RECOMMENDATION_NOT_INTERESTED", metadata: { source: "recommendation", position: position + 1 } });
    setData((current) => (current ? { ...current, items: current.items.filter((item) => item.eventId !== event.eventId) } : current));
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
      actions={<VisitorPersonalizationPreferences />}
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
