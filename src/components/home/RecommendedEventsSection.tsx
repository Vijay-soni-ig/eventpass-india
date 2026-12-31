import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { api } from "@/lib/apiClient";
import { EventPhoto } from "@/components/home/EventPhoto";
import { HomeSection, SWIPE_ROW } from "@/components/home/HomeSection";
import { Button } from "@/components/ui/button";
import { InterestsDialog } from "@/components/account/InterestsDialog";
import { useAuth } from "@/hooks/useAuth";
import { ticketPriceLabel } from "@/lib/eventLabels";
import { eventDayLabel } from "@/lib/homePage";
import { getPublicDetailPath } from "@/lib/publicUrls";
import { cn } from "@/lib/utils";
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
    const query = new URLSearchParams({ limit: "4" });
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

  const firstName = user?.fullName?.trim().split(/\s+/)[0];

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
    <HomeSection
      id="recommended-events"
      title={firstName ? `Picked for you, ${firstName}` : "Picked for you"}
      subtitle={data.reason ?? undefined}
      actions={user ? <><Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>Change my interests</Button><InterestsDialog open={editing} onOpenChange={setEditing} /></> : undefined}
    >
      <ul className={cn(SWIPE_ROW, "md:grid-cols-2 xl:grid-cols-4")}>
        {data.items.map((event, position) => {
          const price = ticketPriceLabel(event.card?.tickets);
          return (
            <li key={event.eventId ?? event.id} className="relative w-72 shrink-0 snap-start md:w-auto">
              <Link
                to={getPublicDetailPath(event)}
                onClick={() => {
                  if (event.eventId) void trackPersonalizationInteraction({ eventId: event.eventId, type: "CLICK", metadata: { source: "recommendation", position: position + 1 } });
                }}
                className="flex h-full items-center gap-3.5 rounded-2xl border border-border bg-card p-3 pr-10 transition-[transform,box-shadow] duration-fast ease-standard hover:-translate-y-1 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transform-none"
              >
                <EventPhoto src={event.coverImageUrl} category={categoryText(event.category)} sizes="96px" className="h-24 w-24 shrink-0 rounded-xl object-cover" />
                <div className="min-w-0">
                  <h3 className="line-clamp-2 font-semibold leading-snug">{event.name}</h3>
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">{[eventDayLabel(event.startDate), event.city].filter(Boolean).join(" · ")}</p>
                  {price && <p className="mt-1 text-sm font-semibold">{price.text}</p>}
                </div>
              </Link>
              <button type="button" aria-label={`Not for me: ${event.name}`} onClick={() => hide(event, position)} className="absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </HomeSection>
  );
}

/** This list carries the category as { name }; others as plain text. */
function categoryText(category: unknown): string | null {
  if (typeof category === "string") return category;
  return category && typeof category === "object" && "name" in category && typeof category.name === "string" ? category.name : null;
}
