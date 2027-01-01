import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EventListCard, type EventCardData } from "@/components/events/EventListCard";
import { SWIPE_ROW } from "@/components/home/HomeSection";
import { usePublicEvents } from "@/hooks/usePublicEvents";
import type { PublicEventListItem } from "@/hooks/usePublicExhibitions";
import { api } from "@/lib/apiClient";
import { cn } from "@/lib/utils";
import type { UniversalEventDetail } from "@/types/event";

/** One row on a computer. */
const SHOWN = 5;

interface SeriesEvent { id: string; startDate: string | null; endDate: string | null; city: string | null; venue: string | null }

/**
 * "Want more?" in one row: the event's own other dates first (when it is one of a series), then what its
 * organizer has coming up, then similar events, then others in its city — each event once, never the one being viewed. Under the row,
 * a few plain links to browse wider. Hidden entirely when there is nothing to suggest and nothing to browse.
 */
export function EventMoreLikeThis({ event }: { event: UniversalEventDetail }) {
  const series = useQuery({
    queryKey: ["public-event-series", event.id],
    queryFn: () => api.get<{ series: { name: string; events: SeriesEvent[] } | null }>(`/api/public/events/${encodeURIComponent(event.id)}/series`),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const slug = event.organizer.slug;
  const fromOrganizer = useQuery({
    queryKey: ["public-organizer-events-raw", slug, "upcoming"],
    queryFn: () => api.get<{ events: PublicEventListItem[] }>(`/api/public/organizers/${encodeURIComponent(slug!)}/events?type=upcoming`),
    enabled: Boolean(slug),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const categoryId = event.category?.id;
  const similar = usePublicEvents(
    { categoryId, eventType: categoryId ? undefined : event.eventType ?? undefined, sort: "soonest", when: "upcoming", page: 1, limit: SHOWN + 2 },
    Boolean(categoryId || event.eventType),
  );
  // A category with little else on: the rest of the row is what is on in the same city.
  const nearby = usePublicEvents({ city: event.city ?? undefined, sort: "soonest", when: "upcoming", page: 1, limit: SHOWN * 2 }, Boolean(event.city));

  const now = Date.now();
  const otherDates: EventCardData[] = (series.data?.series?.events ?? [])
    .filter((date) => date.id !== event.id && new Date(date.endDate ?? date.startDate ?? 0).getTime() >= now)
    // A date of the same series is the same event on another day: it shares this one's cover, type and organizer.
    .map((date) => ({ ...date, title: event.title, eventType: event.eventType, coverImageUrl: event.coverImageUrl, category: event.category, organizer: event.organizer }));
  const seen = new Set<string>([event.id]);
  const items = [...otherDates, ...(fromOrganizer.data?.events ?? []), ...(similar.data?.events ?? []), ...(nearby.data?.events ?? [])]
    .filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
    .slice(0, SHOWN);

  const typeLabel = event.eventType ? `${event.eventType.charAt(0)}${event.eventType.slice(1).toLowerCase()} events` : null;
  const browse = [
    event.city && { to: `/events?city=${encodeURIComponent(event.city)}`, label: `Events in ${event.city}` },
    categoryId ? { to: `/events?categoryId=${encodeURIComponent(categoryId)}`, label: `${event.category!.name} events` } : typeLabel && { to: `/events?eventType=${encodeURIComponent(event.eventType)}`, label: typeLabel },
    categoryId && event.genre && { to: `/events?categoryId=${encodeURIComponent(categoryId)}&genreId=${encodeURIComponent(event.genre.id)}`, label: `${event.genre.name} events` },
    { to: "/events", label: "All events" },
  ].filter((link): link is { to: string; label: string } => Boolean(link));

  // Nothing until every source has answered, so the heading and the row don't change under the visitor.
  if (series.isLoading || fromOrganizer.isLoading || similar.isLoading || nearby.isLoading) return null;

  const lead = otherDates.length > 0
    ? `Other dates of ${series.data!.series!.name} first, then more like it.`
    : "More from this organizer, events like this one and others nearby.";

  return (
    <section aria-labelledby="more-like-this-heading" className="border-t bg-muted/30" data-testid="event-more-like-this">
      <div className="container mx-auto px-4 py-8 sm:py-12">
        <h2 id="more-like-this-heading" className="font-display text-2xl font-semibold">{items.length > 0 ? "You might also like" : "Find more events"}</h2>
        {items.length > 0 && (
          <>
            <p className="mt-0.5 text-sm text-muted-foreground">{lead}</p>
            {/* Phones: one row to swipe through, so the suggestions don't make the page four cards longer. */}
            <ul className={cn(SWIPE_ROW, "mt-5 md:grid-cols-3 lg:grid-cols-5")}>
              {items.map((item) => <EventListCard key={item.id} event={item} ended={false} layout="row" />)}
            </ul>
          </>
        )}
        <nav aria-label="Browse more events" className="mt-5">
          <ul className="flex flex-wrap gap-2">
            {browse.map((link) => (
              <li key={link.to}><Link to={link.to} className="inline-flex min-h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-medium transition-colors hover:bg-muted">{link.label}</Link></li>
            ))}
          </ul>
        </nav>
      </div>
    </section>
  );
}
