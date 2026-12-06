import { EventListCard } from "@/components/events/EventListCard";
import { usePublicEvents } from "@/hooks/usePublicEvents";

interface SimilarEventsProps {
  currentEventId: string;
  categoryId: string | null;
  eventType: string | null;
}

const SHOWN = 3;

/**
 * Upcoming public events like this one: same category, or the same event type when the
 * event has no category. Uses the normal public events list (so it only ever shows live,
 * public events) and hides itself while loading, on error, or when there is nothing to show.
 */
export function SimilarEvents({ currentEventId, categoryId, eventType }: SimilarEventsProps) {
  const { data } = usePublicEvents(
    {
      categoryId: categoryId ?? undefined,
      eventType: categoryId ? undefined : eventType ?? undefined,
      sort: "soonest",
      when: "upcoming",
      page: 1,
      limit: SHOWN + 1,
    },
    Boolean(categoryId || eventType),
  );
  const events = (data?.events ?? []).filter((event) => event.id !== currentEventId).slice(0, SHOWN);
  if (!events.length) return null;

  return (
    <section aria-labelledby="similar-events-heading">
      <h2 id="similar-events-heading" className="font-display text-2xl font-semibold">Similar events</h2>
      <ul className="mt-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {events.map((event) => <EventListCard key={event.id} event={event} ended={false} />)}
      </ul>
    </section>
  );
}
