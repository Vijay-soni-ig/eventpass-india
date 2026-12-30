import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EventListCard, type EventCardData } from "@/components/events/EventListCard";
import { usePublicEvents } from "@/hooks/usePublicEvents";
import type { PublicEventListItem } from "@/hooks/usePublicExhibitions";
import { api } from "@/lib/apiClient";
import type { UniversalEventDetail } from "@/types/event";

const SHOWN = 4;

interface SeriesEvent { id: string; startDate: string | null; endDate: string | null; city: string | null; venue: string | null }

/**
 * "Want more?" in one row: the event's own other dates first (when it is one of a series), then what its
 * organizer has coming up, then similar events — each event once, never the one being viewed. Under the row,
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

  const now = Date.now();
  const otherDates: EventCardData[] = (series.data?.series?.events ?? [])
    .filter((date) => date.id !== event.id && new Date(date.endDate ?? date.startDate ?? 0).getTime() >= now)
    // A date of the same series is the same event on another day: it shares this one's cover, type and organizer.
    .map((date) => ({ ...date, title: event.title, eventType: event.eventType, coverImageUrl: event.coverImageUrl, category: event.category, organizer: event.organizer }));
  const seen = new Set<string>([event.id]);
  const items = [...otherDates, ...(fromOrganizer.data?.events ?? []), ...(similar.data?.events ?? [])]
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
  if (series.isLoading || fromOrganizer.isLoading || similar.isLoading) return null;

  const lead = otherDates.length > 0
    ? `Other dates of ${series.data!.series!.name} first, then more like it.`
    : "More from this organizer and events like this one.";

  return (
    <section aria-labelledby="more-like-this-heading" className="border-t bg-muted/30" data-testid="event-more-like-this">
      <div className="container mx-auto px-4 py-8 sm:py-12">
        <h2 id="more-like-this-heading" className="font-display text-2xl font-semibold">{items.length > 0 ? "You might also like" : "Find more events"}</h2>
        {items.length > 0 && (
          <>
            <p className="mt-0.5 text-sm text-muted-foreground">{lead}</p>
            {/* Phones: one row to swipe through, so the suggestions don't make the page four cards longer. */}
            <ul className="-mx-4 mt-5 flex snap-x snap-mandatory scroll-px-4 scroll-smooth [scrollbar-width:none] motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-4 [&>li]:w-60 [&>li]:shrink-0 [&>li]:snap-start sm:[&>li]:w-auto">
              {items.map((item) => <EventListCard key={item.id} event={item} ended={false} />)}
            </ul>
          </>
        )}
        <nav aria-label="Browse more events" className="mt-5">
          <ul className="flex flex-wrap gap-x-5 gap-y-1">
            {browse.map((link) => (
              <li key={link.to}><Link to={link.to} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline">{link.label}</Link></li>
            ))}
          </ul>
        </nav>
      </div>
    </section>
  );
}
