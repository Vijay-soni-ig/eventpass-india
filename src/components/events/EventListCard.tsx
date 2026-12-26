import { Link } from "react-router-dom";
import { ArrowRight, Heart, MapPin, Monitor, Star } from "lucide-react";
import { EventCoverFallback } from "@/components/ui/event-cover-fallback";
import { getPublicEventPath } from "@/lib/publicUrls";
import { eventTypeLabel, ticketPriceLabel } from "@/lib/eventLabels";
import { interestedCountLabel, organizerCardRatingLabel, ratingLabel, savedCountLabel } from "@/lib/socialProof";
import { ApproxPrice } from "@/components/ui/approx-price";
import { eventPlaceLabel, type AttendanceMode } from "@/lib/attendanceMode";

/** The few fields of an event the card needs (the list API returns more). */
export interface EventCardData {
  id: string;
  title: string;
  eventType: string;
  coverImageUrl: string | null;
  startDate: string | null;
  venue: string | null;
  city: string | null;
  attendanceMode?: AttendanceMode;
  category: { name: string } | null;
  organizer: { name: string };
  ticketSummary?: Parameters<typeof ticketPriceLabel>[0];
  savedCount?: number;
  interestedCount?: number;
  /** Only when the organizer shows it and enough people rated. */
  rating?: { average: number; count: number } | null;
  /** The organizer's rating, for an event not rated itself (every upcoming one). */
  organizerRating?: { average: number; count: number; events: number } | null;
  featured?: boolean;
}

function dateBadge(value: string | null): { day: string; month: string } | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return { day: String(date.getDate()), month: date.toLocaleDateString("en-IN", { month: "short" }).toUpperCase() };
}

function dateLine(value: string | null): string {
  if (!value) return "Date to be announced";
  return new Date(value).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

/** One event in the discovery list: cover with a date badge, what and where, the ticket price, and who runs it. */
export function EventListCard({ event, ended }: { event: EventCardData; ended: boolean }) {
  const badge = dateBadge(event.startDate);
  const price = ended ? null : ticketPriceLabel(event.ticketSummary);
  const saved = ended ? null : savedCountLabel(event.savedCount);
  // What people who went thought says more than who is interested, so it takes that line when there is one.
  const rating = ratingLabel(event.rating);
  // An event not rated itself (every upcoming one) shows its organizer's track record on that line instead.
  const organizerRating = rating ? null : organizerCardRatingLabel(event.organizerRating);
  const interested = ended || rating || organizerRating ? null : interestedCountLabel(event.interestedCount);
  return (
    <li className="min-w-0">
      <Link
        to={getPublicEventPath(event.id)}
        className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card transition-[box-shadow,transform,border-color] duration-base ease-standard hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg motion-reduce:transform-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <div className="relative aspect-[16/10] overflow-hidden bg-muted">
          {event.coverImageUrl ? (
            <img
              src={event.coverImageUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-slow ease-standard group-hover:scale-105 motion-reduce:transform-none"
            />
          ) : (
            <EventCoverFallback type={event.eventType} category={event.category?.name} />
          )}
          {badge && (
            <div className="absolute left-3 top-3 flex min-w-12 flex-col items-center rounded-xl bg-background/95 px-2.5 py-1.5 text-center shadow-sm backdrop-blur" aria-hidden="true">
              <span className="font-display text-lg font-semibold leading-none">{badge.day}</span>
              <span className="mt-0.5 text-xs font-semibold tracking-wide text-muted-foreground">{badge.month}</span>
            </div>
          )}
          {event.featured && (
            <span className="absolute right-3 top-3 rounded-full border border-warning/40 bg-background/95 px-2.5 py-1 text-xs font-semibold text-warning-ink shadow-sm backdrop-blur" data-testid="event-card-featured">
              Featured
            </span>
          )}
          <span className="absolute bottom-3 left-3 rounded-full bg-background/95 px-2.5 py-1 text-xs font-medium text-foreground shadow-sm backdrop-blur">
            {event.category?.name ?? eventTypeLabel(event.eventType)}
          </span>
        </div>
        <div className="flex flex-1 flex-col gap-2 p-4">
          <h2 className="line-clamp-2 font-semibold leading-snug group-hover:text-primary">{event.title}</h2>
          <p className="text-sm text-muted-foreground">{dateLine(event.startDate)}</p>
          {rating && (
            <p className="flex items-center gap-1.5 text-sm text-foreground" data-testid="event-card-rating">
              <Star className="h-3.5 w-3.5 shrink-0 fill-warning text-warning" aria-hidden="true" />
              <span className="sr-only">{rating.spoken}</span>
              <span aria-hidden="true"><span className="font-medium">{rating.average}</span> <span className="text-muted-foreground">· {rating.count}</span></span>
            </p>
          )}
          {organizerRating && (
            <p className="flex items-center gap-1.5 text-sm text-foreground" data-testid="event-card-organizer-rating">
              <Star className="h-3.5 w-3.5 shrink-0 fill-warning text-warning" aria-hidden="true" />
              <span className="sr-only">{organizerRating.spoken}</span>
              <span aria-hidden="true"><span className="font-medium">{organizerRating.average}</span> <span className="text-muted-foreground">· {organizerRating.detail}</span></span>
            </p>
          )}
          {interested && (
            <p className="flex items-center gap-1.5 text-sm font-medium text-foreground" data-testid="event-card-interested">
              <Star className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
              {interested}
            </p>
          )}
          {saved && !interested && !rating && !organizerRating && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="event-card-saved">
              <Heart className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {saved}
            </p>
          )}
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {event.attendanceMode === "ONLINE" ? <Monitor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            <span className="truncate">{eventPlaceLabel(event, "Venue to be announced")}</span>
          </p>
          <div className="mt-auto flex items-end justify-between gap-3 pt-3">
            <div className="min-w-0">
              {ended ? (
                <p className="text-sm font-semibold text-muted-foreground" data-testid="event-card-ended">
                  Event ended
                </p>
              ) : (
                price && (
                  <p className={`text-sm font-semibold ${price.soldOut ? "text-destructive-ink" : "text-foreground"}`} data-testid="event-card-price">
                    {price.text}
                    <ApproxPrice inr={price.amount} />
                  </p>
                )
              )}
              <p className="truncate text-xs text-muted-foreground">{event.organizer.name}</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
              {ended ? "Details" : "View"} <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
            </span>
          </div>
        </div>
      </Link>
    </li>
  );
}
