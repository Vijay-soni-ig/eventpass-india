import { useState } from "react";
import { CalendarDays, Mic2, Store, Ticket } from "lucide-react";
import { cn } from "@/lib/utils";
import { eventCoverPhotoSources, pickEventCoverPhoto, type CategoryLike } from "@/lib/eventCoverPhoto";

interface EventCoverFallbackProps {
  /** Event type from the API (EXHIBITION, CONFERENCE, ...). */
  type?: string | null;
  /** Category name, if known. Picks the default photo before the event type does. */
  category?: CategoryLike;
  className?: string;
  iconClassName?: string;
}

function iconFor(type?: string | null) {
  switch ((type ?? "").toUpperCase()) {
    case "EXHIBITION":
    case "TRADE_SHOW":
    case "FAIR":
      return Store;
    case "CONFERENCE":
    case "SEMINAR":
    case "WORKSHOP":
      return Mic2;
    case "TICKETED":
      return Ticket;
    default:
      return CalendarDays;
  }
}

/** Stand-in for an event with no (or a broken) cover photo: a default photo for its category.
 *  Decorative only: it claims nothing about the event, and the card text carries the info.
 *  If the photo itself cannot load, it falls back to the branded gradient with an icon. */
export function EventCoverFallback({ type, category, className, iconClassName }: EventCoverFallbackProps) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const Icon = iconFor(type);
  if (!photoFailed) {
    const { src, srcSet } = eventCoverPhotoSources(pickEventCoverPhoto(category, type));
    return (
      <div className={cn("relative h-full w-full overflow-hidden bg-muted", className)} aria-hidden="true" data-testid="event-cover-default">
        <img
          src={src}
          srcSet={srcSet}
          sizes="(min-width: 1024px) 400px, (min-width: 640px) 50vw, 100vw"
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={() => setPhotoFailed(true)}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-foreground/30 to-transparent" />
      </div>
    );
  }
  return (
    <div className={cn("relative flex h-full w-full items-center justify-center overflow-hidden gradient-hero", className)} aria-hidden="true">
      <svg className="absolute inset-0 h-full w-full text-on-brand/10" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="evt-cover-grid" width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M32 0H0V32" fill="none" stroke="currentColor" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#evt-cover-grid)" />
      </svg>
      <Icon className={cn("relative h-10 w-10 text-on-brand/80", iconClassName)} strokeWidth={1.5} />
    </div>
  );
}
