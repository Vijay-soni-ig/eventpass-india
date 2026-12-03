import { CalendarDays, Mic2, Store, Ticket } from "lucide-react";
import { cn } from "@/lib/utils";

interface EventCoverFallbackProps {
  /** Event type from the API (EXHIBITION, CONFERENCE, ...). Picks the icon only. */
  type?: string | null;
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

/** Branded stand-in for an event with no (or a broken) cover photo. Decorative
 *  only: it claims nothing about the event, and the card text carries the info. */
export function EventCoverFallback({ type, className, iconClassName }: EventCoverFallbackProps) {
  const Icon = iconFor(type);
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
