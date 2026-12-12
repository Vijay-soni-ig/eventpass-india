import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Calendar, MapPin } from "lucide-react";
import { api } from "@/lib/apiClient";
import { formatEventDays } from "@/lib/eventDates";
import { getPublicEventPath } from "@/lib/publicUrls";
import { formatPlace } from "@/lib/place";

interface SeriesEvent { id: string; title: string; startDate: string | null; endDate: string | null; city: string | null; venue: string | null }

/**
 * The other upcoming dates when an event is one of a run (a weekly workshop, a multi-city tour).
 * Hidden while loading, on error, or when the event is not part of a series.
 */
export function EventSeriesDates({ eventId }: { eventId: string }) {
  const { data } = useQuery({
    queryKey: ["public-event-series", eventId],
    queryFn: () => api.get<{ series: { name: string; events: SeriesEvent[] } | null }>(`/api/public/events/${encodeURIComponent(eventId)}/series`),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const series = data?.series;
  if (!series) return null;

  return (
    <section aria-labelledby="series-dates-heading">
      <h2 id="series-dates-heading" className="font-display text-2xl font-semibold">More dates: {series.name}</h2>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {series.events.map((event) => {
          const here = event.id === eventId;
          const place = formatPlace(event.venue, event.city);
          return (
            <li key={event.id}>
              <Link
                to={getPublicEventPath(event.id)}
                aria-current={here ? "page" : undefined}
                className={`block rounded-xl border p-4 transition-colors hover:border-primary ${here ? "border-primary bg-primary/5" : "border-border bg-card"}`}
              >
                <p className="flex items-center gap-2 font-medium"><Calendar className="h-4 w-4 text-primary" aria-hidden="true" />{formatEventDays(event.startDate, event.endDate)}</p>
                {place && <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><MapPin className="h-4 w-4" aria-hidden="true" />{place}</p>}
                {here && <p className="mt-2 text-xs font-medium text-primary">You are viewing this date</p>}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
