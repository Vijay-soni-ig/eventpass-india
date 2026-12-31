import { Link } from "react-router-dom";
import { Star, Users } from "lucide-react";
import { SaveButton } from "@/components/SaveButton";
import { EventPhoto } from "@/components/home/EventPhoto";
import { ticketPriceLabel } from "@/lib/eventLabels";
import { eventDayLabel } from "@/lib/homePage";
import { formatPlace } from "@/lib/place";
import { canSaveListing, getPublicDetailPath } from "@/lib/publicUrls";
import { interestedCountLabel } from "@/lib/socialProof";
import type { EventCardFacts, Exhibition } from "@/types/exhibitor";

/** One true reason to look closer, the most urgent first: few tickets left, a rating, how many are interested. */
function Fact({ card }: { card: EventCardFacts }) {
  const left = card.tickets?.fewLeft;
  if (left) return <span className="whitespace-nowrap rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive-ink">{left > 20 ? "Filling fast" : `Only ${left} left`}</span>;
  if (card.rating) {
    const { average, count, of } = card.rating;
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
        <Star className="h-3.5 w-3.5 fill-current text-warning" aria-hidden="true" />
        <span className="sr-only">{of === "organizer" ? "Organizer rated" : "Rated"} {average.toFixed(1)} out of 5 by {count} people</span>
        <span aria-hidden="true" title={of === "organizer" ? "Rating of the organizer's earlier events" : undefined}>{average.toFixed(1)} ({count.toLocaleString("en-IN")})</span>
      </span>
    );
  }
  const interested = interestedCountLabel(card.interested);
  if (!interested) return null;
  return <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground"><Users className="h-3.5 w-3.5" aria-hidden="true" />{interested}</span>;
}

/** An event on the home page: picture with its day, name, place, price and one reason to look closer. */
export function HomeEventCard({ event }: { event: Exhibition }) {
  const path = getPublicDetailPath(event);
  const place = formatPlace(event.venue, event.city);
  const price = ticketPriceLabel(event.card?.tickets);
  return (
    <li className="group relative w-56 shrink-0 snap-start md:w-auto">
      <Link
        to={path}
        className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card transition-[transform,box-shadow] duration-base ease-standard hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-safe:group-hover:-translate-y-1.5"
      >
        <div className="relative h-44 overflow-hidden bg-muted sm:h-48">
          <EventPhoto src={event.coverImageUrl} category={event.category} className="h-full w-full object-cover transition-transform duration-slow ease-standard motion-safe:group-hover:scale-105" />
          <span className="absolute bottom-3 left-3 rounded-lg bg-card px-2.5 py-1 text-sm font-semibold shadow-sm">{eventDayLabel(event.startDate)}</span>
        </div>
        <div className="flex flex-1 flex-col p-3.5">
          <h3 className="line-clamp-2 font-semibold leading-snug">{event.name}</h3>
          {place && <span className="mt-1 truncate text-sm text-muted-foreground">{place}</span>}
          <span className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-3">
            {price && <span className="text-sm font-semibold">{price.text}</span>}
            {event.card && <Fact card={event.card} />}
          </span>
        </div>
      </Link>
      {canSaveListing(event) && <SaveButton exhibitionId={event.id} returnTo={path} iconOnly />}
    </li>
  );
}
