import { Star, Users } from "lucide-react";
import { interestedCountLabel } from "@/lib/socialProof";

interface Rating { average: number; count: number }

interface EventFactProps {
  /** Tickets left, only once the organizer's "Filling fast" rule applies. */
  fewLeft?: number | null;
  rating?: Rating | null;
  /** The organizer's earlier events, for one not rated itself. */
  organizerRating?: Rating | null;
  interested?: number | null;
}

/** One true reason to look closer, the most urgent first: few tickets left, a rating, how many are interested. */
export function EventFact({ fewLeft, rating, organizerRating, interested }: EventFactProps) {
  if (fewLeft) return <span className="whitespace-nowrap rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive-ink" data-testid="event-card-few-left">{fewLeft > 20 ? "Filling fast" : `Only ${fewLeft} left`}</span>;
  const shown = rating ?? organizerRating;
  if (shown && shown.count > 0) {
    const average = shown.average.toFixed(1);
    const count = shown.count.toLocaleString("en-IN");
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground" data-testid={rating ? "event-card-rating" : "event-card-organizer-rating"}>
        <Star className="h-3.5 w-3.5 fill-current text-warning" aria-hidden="true" />
        <span className="sr-only">{rating ? "Rated" : "Organizer rated"} {average} out of 5 by {count} {shown.count === 1 ? "person" : "people"}</span>
        <span aria-hidden="true" title={rating ? undefined : "Rating of the organizer's earlier events"}>{average} ({count})</span>
      </span>
    );
  }
  const label = interestedCountLabel(interested);
  if (!label) return null;
  return <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground" data-testid="event-card-interested"><Users className="h-3.5 w-3.5" aria-hidden="true" />{label}</span>;
}
