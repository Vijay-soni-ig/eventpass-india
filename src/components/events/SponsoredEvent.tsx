import { Link } from "react-router-dom";
import { CalendarDays, MapPin } from "lucide-react";
import { EventPhoto } from "@/components/home/EventPhoto";
import { ApproxPrice } from "@/components/ui/approx-price";
import { eventPlaceLabel } from "@/lib/attendanceMode";
import { ticketPriceLabel } from "@/lib/eventLabels";
import { eventDayLabel } from "@/lib/homePage";
import { formatPlace } from "@/lib/place";
import { getPublicEventPath } from "@/lib/publicUrls";
import type { UniversalEventListItem } from "@/types/event";

/** A paid featured event, as one wide card that says it is paid for. */
export function SponsoredEvent({ event }: { event: UniversalEventListItem }) {
  const price = ticketPriceLabel(event.ticketSummary);
  const place = event.attendanceMode && event.attendanceMode !== "IN_PERSON" ? eventPlaceLabel(event, "") : formatPlace(event.venue, event.city);
  return (
    <Link
      to={getPublicEventPath(event.id)}
      data-testid="sponsored-event"
      className="group grid overflow-hidden rounded-3xl bg-tile-2 text-on-brand transition-shadow duration-base ease-standard hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:grid-cols-[42%_1fr]"
    >
      <span className="block h-36 overflow-hidden [clip-path:ellipse(95%_100%_at_50%_0)] sm:h-52 sm:[clip-path:ellipse(95%_130%_at_6%_50%)]">
        <EventPhoto src={event.coverImageUrl} category={event.category?.name} sizes="(min-width: 640px) 42vw, 100vw" className="h-full w-full object-cover transition-transform duration-slow ease-standard motion-safe:group-hover:scale-105" />
      </span>
      <span className="flex flex-col items-start justify-between gap-4 p-5 sm:p-6 lg:flex-row lg:items-center lg:gap-6 lg:px-8">
        <span className="min-w-0">
          <span className="inline-block rounded-full border border-on-brand/50 px-3 py-0.5 text-xs font-medium">Sponsored</span>
          <span className="mt-2 line-clamp-2 block font-display text-xl font-semibold leading-tight sm:text-2xl">{event.title}</span>
          <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
            <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />{eventDayLabel(event.startDate)}</span>
            {place && <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />{place}</span>}
            {price && <span>{price.text}<ApproxPrice inr={price.amount} className="!text-on-brand" /></span>}
          </span>
        </span>
        <span className="inline-flex h-11 shrink-0 items-center rounded-xl bg-card px-5 font-semibold text-foreground">{price && !price.soldOut ? "Book now" : "See event"}</span>
      </span>
    </Link>
  );
}
