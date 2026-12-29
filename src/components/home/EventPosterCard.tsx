import { useState } from "react";
import { Link } from "react-router-dom";
import { MapPin, X } from "lucide-react";
import { EventCoverFallback } from "@/components/ui/event-cover-fallback";
import { SaveButton } from "@/components/SaveButton";
import { getMinTicketPrice } from "@/components/ExhibitionCard";
import { canSaveListing, getPublicDetailPath } from "@/lib/publicUrls";
import type { Exhibition } from "@/types/exhibitor";
import { formatPlace } from "@/lib/place";

interface EventPosterCardProps {
  exhibition: Exhibition;
  /** A label the caller can stand behind (for example "Featured"); never made up per card. */
  tag?: string;
  onPrimaryClick?: () => void;
  /** For a suggestion the visitor may turn down: shows one small x on the picture. */
  onHide?: () => void;
}

function dateLine(value: string | null): string {
  if (!value) return "Date to be announced";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date to be announced";
  return date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

/**
 * One event as a poster for a sideways row: a tall picture with the date on it, then the name, where, and the price.
 * The whole card is one link; the save button sits on top of the picture.
 */
export function EventPosterCard({ exhibition, tag, onPrimaryClick, onHide }: EventPosterCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = !!exhibition.coverImageUrl && !imgFailed;
  const path = getPublicDetailPath(exhibition);
  const minPrice = getMinTicketPrice(exhibition);
  // Linked events price their tickets on the event page; only a plain listing has a price to show here.
  const price = exhibition.eventId ? null : minPrice === 0 ? "Free" : `From ₹${minPrice.toLocaleString("en-IN")}`;
  const place = formatPlace(exhibition.venue, exhibition.city);

  return (
    <li className="w-44 shrink-0 snap-start sm:w-52 lg:w-56">
      <div className="group relative">
        <Link
          to={path}
          onClick={onPrimaryClick}
          className="block rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-muted shadow-sm transition-shadow duration-base ease-standard group-hover:shadow-lg">
            {showImage ? (
              <img
                src={exhibition.coverImageUrl}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover transition-transform duration-slow ease-standard group-hover:scale-105 motion-reduce:transform-none"
              />
            ) : (
              <EventCoverFallback type="EXHIBITION" category={exhibition.category} />
            )}
            {tag && <span className="absolute left-2 top-2 rounded-md bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">{tag}</span>}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-foreground/80 via-foreground/40 to-transparent px-3 pb-2.5 pt-8">
              <p className="text-sm font-semibold text-background">{dateLine(exhibition.startDate)}</p>
            </div>
          </div>
          <h3 className="mt-2 line-clamp-2 text-sm font-semibold leading-snug group-hover:text-primary">{exhibition.name}</h3>
          {place && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{place}</span>
            </p>
          )}
          {price && <p className="mt-0.5 text-xs font-medium text-foreground">{price}</p>}
        </Link>
        {canSaveListing(exhibition) && <SaveButton exhibitionId={exhibition.id} returnTo={path} iconOnly />}
        {onHide && (
          <button
            type="button"
            onClick={onHide}
            aria-label={`Not interested in ${exhibition.name}`}
            title="Not interested"
            className="absolute left-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm transition-colors after:absolute after:-inset-1.5 hover:bg-background"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}
