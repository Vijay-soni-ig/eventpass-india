import { useEffect, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/apiClient";
import { Rail } from "@/components/home/Rail";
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
  const subtitle = data.reason ? "Because of " + data.reason + "." : "Discover events selected from your interests and browsing context.";

  const track = (event: Exhibition, position: number, type: "RECOMMENDATION_NOT_INTERESTED" | "RECOMMENDATION_DISMISS") => {
    if (event.eventId) void trackPersonalizationInteraction({ eventId: event.eventId, type, metadata: { source: "recommendation", position: position + 1 } });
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
      seeAllTo="/exhibitions"
    >
      {data.items.map((event, position) => (
        <EventPosterCard
          key={event.eventId ?? event.id}
          exhibition={event}
          onPrimaryClick={() => {
            if (event.eventId) void trackPersonalizationInteraction({ eventId: event.eventId, type: "CLICK", metadata: { source: "recommendation", position: position + 1 } });
          }}
          footer={
            <div className="mt-1 flex items-center justify-between">
              <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs text-muted-foreground" aria-label={"Not interested in " + event.name} onClick={() => track(event, position, "RECOMMENDATION_NOT_INTERESTED")}>
                Not interested
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label={"Dismiss " + event.name} onClick={() => track(event, position, "RECOMMENDATION_DISMISS")}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          }
        />
      ))}
    </Rail>
  );
}
