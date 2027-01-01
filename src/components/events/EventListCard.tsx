import { EventFact } from "@/components/events/EventFact";
import { EventTile } from "@/components/events/EventTile";
import { ApproxPrice } from "@/components/ui/approx-price";
import { eventPlaceLabel, type AttendanceMode } from "@/lib/attendanceMode";
import { ticketPriceLabel } from "@/lib/eventLabels";
import { eventDayLabel } from "@/lib/homePage";
import { formatPlace } from "@/lib/place";
import { getPublicEventPath } from "@/lib/publicUrls";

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
  ticketSummary?: Parameters<typeof ticketPriceLabel>[0];
  interestedCount?: number;
  /** Only when the organizer shows it and enough people rated. */
  rating?: { average: number; count: number } | null;
  /** The organizer's rating, for an event not rated itself (every upcoming one). */
  organizerRating?: { average: number; count: number; events: number } | null;
  featured?: boolean;
  exhibition?: { id: string } | null;
}

interface EventListCardProps {
  event: EventCardData;
  ended: boolean;
  /** Replaces the day on the picture, for example with the start time under a day heading. Null shows nothing. */
  badge?: string | null;
  layout?: "grid" | "row";
}

/** One event from the events API, as a card. */
export function EventListCard({ event, ended, badge, layout }: EventListCardProps) {
  const price = ended ? null : ticketPriceLabel(event.ticketSummary);
  // The city is added only when the venue does not name it already.
  const place = event.attendanceMode === "ONLINE" || event.attendanceMode === "HYBRID"
    ? eventPlaceLabel(event, "Venue to be announced")
    : formatPlace(event.venue, event.city) || "Venue to be announced";
  return (
    <EventTile
      layout={layout}
      path={getPublicEventPath(event.id)}
      title={event.title}
      photo={event.coverImageUrl}
      category={event.category?.name ?? event.eventType}
      badge={badge === undefined ? eventDayLabel(event.startDate, ended) : badge}
      place={place}
      sponsored={event.featured}
      price={ended ? (
        <span className="text-sm font-semibold text-muted-foreground" data-testid="event-card-ended">Event ended</span>
      ) : price && (
        <span className={`text-sm font-semibold ${price.soldOut ? "text-destructive-ink" : ""}`} data-testid="event-card-price">{price.text}<ApproxPrice inr={price.amount} /></span>
      )}
      fact={<EventFact fewLeft={ended ? null : event.ticketSummary?.fewLeft} rating={event.rating} organizerRating={event.organizerRating} interested={ended ? null : event.interestedCount} />}
      saveId={event.exhibition?.id}
    />
  );
}
