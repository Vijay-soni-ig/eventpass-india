import { useState } from "react";
import { Link } from "react-router-dom";
import { Calendar, MapPin, ArrowRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EventCoverFallback } from "@/components/ui/event-cover-fallback";
import { SaveButton } from "@/components/SaveButton";
import { canSaveListing, getPublicDetailPath } from "@/lib/publicUrls";
import type { Exhibition } from "@/types/exhibitor";
import { ApproxPrice } from "@/components/ui/approx-price";
import { formatPlace } from "@/lib/place";

interface ExhibitionCardProps {
  exhibition: Exhibition;
  /** Set only by a caller that actually knows this card belongs to a
   *  meaningful group (e.g. the homepage's "Featured" section literally
   *  chose to feature it) — never derived from the card itself, so this
   *  never becomes fabricated per-card social proof. */
  badgeType?: "Featured" | "Editor's Pick";
  /** "list" = a compact horizontal row (image left, content right) for the
   *  Exhibition Listing page's List view. Same data/fields either way —
   *  only the arrangement changes. Defaults to the original vertical grid
   *  card. */
  layout?: "grid" | "list";
  onPrimaryClick?: () => void;
}

const badgeStyles: Record<string, string> = {
  "Featured": "bg-primary text-primary-foreground",
  "Editor's Pick": "bg-foreground text-background",
};

export function getMinTicketPrice(exhibition: Exhibition): number {
  const prices = (exhibition.ticketTypes ?? []).map((t) => Number(t.price));
  return prices.length ? Math.min(...prices) : 0;
}

function formatDate(dateString: string | null) {
  if (!dateString) return "TBA";
  const d = new Date(dateString);
  return d.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

const ExhibitionCard = ({ exhibition, badgeType, layout = "grid", onPrimaryClick }: ExhibitionCardProps) => {
  const minPrice = getMinTicketPrice(exhibition);
  const isFree = minPrice === 0;
  // 001E: linked exhibitions use the canonical Universal Event detail.
  // The legacy Exhibition route remains available only for genuinely unlinked legacy records.
  const isUniversalEvent = Boolean(exhibition.eventId);
  const detailPath = getPublicDetailPath(exhibition);
  // Some seeded/uploaded cover images 404 (the row has a URL but the file
  // behind it is missing) — a plain image element with no error handling
  // shows the browser's broken-image icon in that case. Track the failure and
  // fall back to the same placeholder used when there's no URL at all, so
  // a dead link never renders differently from "no image".
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = !!exhibition.coverImageUrl && !imgFailed;

  const priceNode = isUniversalEvent ? null : isFree ? (
    <span className="text-sm font-semibold" style={{ color: "hsl(160, 72%, 36%)" }}>Free</span>
  ) : (
    <span className="text-sm font-semibold text-foreground">₹{minPrice.toLocaleString("en-IN")} onwards<ApproxPrice inr={minPrice} /></span>
  );

  const image = (
    <>
      {showImage ? (
        <img
          src={exhibition.coverImageUrl}
          alt={exhibition.name}
          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <EventCoverFallback type="EXHIBITION" category={exhibition.category} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-foreground/40 to-transparent" />
      {badgeType && (
        <span className={`absolute top-3 left-3 text-xs font-semibold px-2.5 py-1 rounded-full ${badgeStyles[badgeType]}`}>
          {badgeType}
        </span>
      )}
    </>
  );

  const categoryChip = exhibition.category ? (
    <span className="inline-flex max-w-full items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
      <span className="truncate">{exhibition.category}</span>
    </span>
  ) : null;

  if (layout === "list") {
    return (
      <Card className="overflow-hidden group transition-all duration-300 hover:shadow-lg border-border/50">
        <div className="flex flex-col sm:flex-row">
          <div className="relative aspect-video sm:aspect-[4/3] sm:w-56 shrink-0 overflow-hidden bg-muted">
            <Link to={detailPath} className="block w-full h-full" onClick={onPrimaryClick} aria-label={`View ${exhibition.name}`}>
              {image}
            </Link>
            {canSaveListing(exhibition) && <SaveButton exhibitionId={exhibition.id} returnTo={detailPath} iconOnly />}
          </div>

          <CardContent className="flex-1 p-4 flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex-1 min-w-0">
              {categoryChip && <div className="mb-1">{categoryChip}</div>}
              <Link to={detailPath} className="block py-2.5 -my-2.5 md:py-0 md:my-0" onClick={onPrimaryClick}>
                <h3 className="font-display text-base font-semibold leading-snug line-clamp-1 mb-1 text-foreground group-hover:text-primary transition-colors">
                  {exhibition.name}
                </h3>
              </Link>
              <p className="text-muted-foreground text-sm line-clamp-1 mb-2">{exhibition.description}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 shrink-0 text-primary" aria-hidden="true" />
                  {formatDate(exhibition.startDate)}
                </span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="w-3.5 h-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate">{exhibition.venue}, {exhibition.city}</span>
                </span>
              </div>
            </div>

            <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-3 shrink-0">
              {priceNode}
              <Button asChild size="sm" className="gap-1.5 min-h-[44px] group/btn">
                <Link to={detailPath}>
                  {isUniversalEvent ? "View Event" : "Book Now"}
                  <ArrowRight className="w-4 h-4 transition-transform group-hover/btn:translate-x-1" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </CardContent>
        </div>
      </Card>
    );
  }

  const start = exhibition.startDate ? new Date(exhibition.startDate) : null;
  const dayLabel = start ? start.toLocaleDateString("en-IN", { day: "2-digit" }) : null;
  const monthLabel = start ? start.toLocaleDateString("en-IN", { month: "short" }).toUpperCase() : null;
  const priceChip = isUniversalEvent ? null : isFree ? "Free" : `From ₹${minPrice.toLocaleString("en-IN")}`;

  return (
    <Card className="group relative overflow-hidden border-border/50 transition-shadow duration-base ease-standard hover:shadow-lg motion-safe:transition-transform motion-safe:hover:-translate-y-0.5">
      {/* The whole card is one click target: the title link is stretched over
          the card (after:absolute after:inset-0). The save button sits above
          it (z-10) so it stays separately clickable. */}
      <div className="relative aspect-[4/3] overflow-hidden bg-muted">
        {showImage ? (
          <img
            src={exhibition.coverImageUrl}
            alt=""
            className="h-full w-full object-cover transition-transform duration-slow ease-standard motion-safe:group-hover:scale-105"
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <EventCoverFallback type="EXHIBITION" category={exhibition.category} />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-foreground/40 to-transparent" />
        {badgeType && (
          <span className={`absolute bottom-3 left-3 text-xs font-semibold px-2.5 py-1 rounded-full ${badgeStyles[badgeType]}`}>
            {badgeType}
          </span>
        )}
        {priceChip && (
          <span className="absolute bottom-3 right-3 rounded-full bg-card px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm">
            {priceChip}
          </span>
        )}
        {canSaveListing(exhibition) && (
          <div className="absolute inset-0 z-10 pointer-events-none [&>button]:pointer-events-auto">
            <SaveButton exhibitionId={exhibition.id} returnTo={detailPath} iconOnly />
          </div>
        )}
      </div>

      <CardContent className="flex gap-3 p-4">
        {dayLabel && (
          <div className="flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-lg bg-secondary text-center" aria-hidden="true">
            <span className="font-display text-lg font-semibold leading-none text-foreground">{dayLabel}</span>
            <span className="mt-1 text-xs font-semibold text-muted-foreground">{monthLabel}</span>
          </div>
        )}
        <div className="min-w-0 flex-1">
          {categoryChip && <div className="mb-1">{categoryChip}</div>}
          <h3 className="font-display text-base font-semibold leading-snug line-clamp-2 text-foreground transition-colors duration-fast group-hover:text-primary">
            <Link
              to={detailPath}
              onClick={onPrimaryClick}
              className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-offset-2 after:rounded-xl"
            >
              {exhibition.name}
            </Link>
          </h3>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{formatDate(exhibition.startDate)}</span>
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{formatPlace(exhibition.venue, exhibition.city)}</span>
          </p>
        </div>
      </CardContent>
    </Card>
  );
};

export default ExhibitionCard;
