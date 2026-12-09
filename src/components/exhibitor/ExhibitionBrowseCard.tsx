import { Link } from "react-router-dom";
import { CalendarDays, ChevronRight, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatExhibitorCurrency } from "@/lib/exhibitorProfile";
import { formatDateRange } from "@/lib/dateRange";
import type { UniversalEventListItem } from "@/types/event";
import { formatPlace } from "@/lib/place";

/**
 * Mobile-first exhibition card used on the exhibitor Home and Search screens:
 * category chip, title, venue, dates and — when the event sells stalls — the
 * cheapest stall price and how many are still free.
 */
export function ExhibitionBrowseCard({ event }: { event: UniversalEventListItem }) {
  const summary = event.stallSummary;
  const place = formatPlace(event.venue, event.city);
  return (
    <Link
      to={`/exhibitor-dashboard/discover/${event.id}`}
      aria-label={`View ${event.title}`}
      className="block min-w-0 rounded-2xl border border-border bg-card p-4 shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-2">
          {event.category && <Badge variant="secondary" className="font-normal">{event.category.name}</Badge>}
          <h3 className="text-base font-semibold leading-snug">{event.title}</h3>
        </div>
        <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="mt-2 space-y-1.5 text-sm text-muted-foreground">
        {place && (
          <p className="flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 truncate">{place}</span></p>
        )}
        <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />{formatDateRange(event.startDate, event.endDate)}</p>
      </div>
      {summary && (
        <div className="mt-3 flex items-end justify-between border-t border-border pt-3">
          {summary.available > 0 && summary.startingPrice !== null ? (
            <div>
              <p className="text-xs text-muted-foreground">Stalls from</p>
              <p className="text-lg font-semibold">{formatExhibitorCurrency(summary.startingPrice)}</p>
            </div>
          ) : <div />}
          <div className="text-right">
            {summary.available > 0 ? (
              <p className="text-sm font-semibold text-success-ink">{summary.available} of {summary.total} {summary.total === 1 ? "stall" : "stalls"} available</p>
            ) : summary.total === 0 ? (
              // No stalls listed yet is not the same as every stall taken.
              <span className="inline-flex rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">Stalls coming soon</span>
            ) : (
              <span className="inline-flex rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">Sold out</span>
            )}
          </div>
        </div>
      )}
    </Link>
  );
}

export function ExhibitionBrowseCardSkeleton() {
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card p-4" aria-hidden="true">
      <div className="h-5 w-20 animate-pulse rounded-full bg-muted" />
      <div className="h-5 w-3/4 animate-pulse rounded bg-muted" />
      <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
      <div className="h-4 w-2/5 animate-pulse rounded bg-muted" />
    </div>
  );
}
