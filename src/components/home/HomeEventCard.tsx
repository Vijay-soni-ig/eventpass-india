import { EventFact } from "@/components/events/EventFact";
import { EventTile } from "@/components/events/EventTile";
import { ticketPriceLabel } from "@/lib/eventLabels";
import { eventDayLabel } from "@/lib/homePage";
import { formatPlace } from "@/lib/place";
import { canSaveListing, getPublicDetailPath } from "@/lib/publicUrls";
import type { Exhibition } from "@/types/exhibitor";

/** The event card for a listing in the older shape (home page, recommendations, saved events). */
export function HomeEventCard({ event, layout = "row", ended = false }: { event: Exhibition; layout?: "row" | "grid"; ended?: boolean }) {
  const price = ended ? null : ticketPriceLabel(event.card?.tickets);
  const rating = event.card?.rating;
  return (
    <EventTile
      layout={layout}
      path={getPublicDetailPath(event)}
      title={event.name}
      photo={event.coverImageUrl}
      category={event.category}
      badge={eventDayLabel(event.startDate, ended)}
      place={formatPlace(event.venue, event.city)}
      price={ended ? <span className="text-sm font-semibold text-muted-foreground">Event ended</span> : price && <span className="text-sm font-semibold">{price.text}</span>}
      fact={event.card && (
        <EventFact
          fewLeft={event.card.tickets?.fewLeft}
          rating={rating?.of === "event" ? rating : null}
          organizerRating={rating?.of === "organizer" ? rating : null}
          interested={event.card.interested}
        />
      )}
      saveId={canSaveListing(event) ? event.id : null}
    />
  );
}
