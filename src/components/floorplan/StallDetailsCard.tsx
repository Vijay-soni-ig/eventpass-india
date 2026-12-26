import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface StallDetailsCardProps {
  title: string;
  /** Under the title: what the stall is, and whose. */
  summary: ReactNode;
  price?: string | null;
  priceNote?: string;
  /** The longer part (facilities, location), under the actions: behind "Details" while the card lies over the map. */
  details: ReactNode;
  /** The main action, or the reason there is none. */
  primary?: ReactNode;
  /** Smaller actions, in a row with "Details". */
  secondary?: ReactNode;
  /** From `xl` up the card stands beside the map with everything open; the caller lays the two out as a grid. */
  beside?: boolean;
  /** Inside a dialog, which has less height than a page. */
  inDialog?: boolean;
  onClose: (byKeyboard: boolean) => void;
}

/**
 * The details of the stall chosen on a map, kept short so the map stays in view: it sticks to the bottom of the
 * screen under a map that leaves room for it (`frame` on ZoomableFloorPlanCanvas), or stands beside it on wide screens
 * and on a phone held sideways (`BESIDE_MAP_ON_SHORT_SCREENS`, for the map).
 */
export const StallDetailsCard = forwardRef<HTMLElement, StallDetailsCardProps>(function StallDetailsCard(
  { title, summary, price, priceNote, details, primary, secondary, beside = false, inDialog = false, onClose },
  ref
) {
  const [open, setOpen] = useState(false);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  // On a short screen the details open below the end of the card: scroll it to them.
  useEffect(() => {
    const details = detailsRef.current;
    const card = details?.parentElement;
    if (open && details && card && details.offsetTop > card.clientHeight - 80) card.scrollTop = details.offsetTop - 12;
  }, [open]);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={`${title} details`}
      className={cn(
        "sticky bottom-0 z-20 max-h-[70svh] space-y-3 overflow-y-auto rounded-lg border border-border bg-card p-3 shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring animate-in fade-in slide-in-from-bottom-2 sm:p-4",
        "sideways:max-h-[calc(100svh-9rem)] sideways:max-w-[17rem]",
        beside && "xl:bottom-auto xl:shadow-none",
        beside && (inDialog ? "xl:top-0 xl:max-h-[calc(85vh-4rem)]" : "xl:top-4 xl:max-h-[calc(100dvh-6rem)]")
      )}
    >
      <div>
      <div className="flex items-start justify-between gap-3">
        <h4 className="min-w-0 pt-0.5 font-semibold text-foreground">{title}</h4>
        <div className="flex shrink-0 items-start gap-1">
          {price && (
            <div className="text-right">
              <p className="text-xl font-bold tabular-nums text-primary">{price}</p>
              {priceNote && <p className="text-xs text-muted-foreground">{priceNote}</p>}
            </div>
          )}
          <Button type="button" size="icon" variant="ghost" className="-mr-2 -mt-2" aria-label="Close stall details" onClick={(e) => onClose(e.detail === 0)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
      {summary}
      </div>
      {primary}
      <div className={cn("flex gap-2", beside && "xl:flex-col")}>
        {secondary}
        <Button type="button" variant="outline" className={cn("min-w-0 flex-1 gap-1 px-2", beside && "xl:hidden")} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />}
          {open ? "Less" : "Details"}
        </Button>
      </div>
      <div ref={detailsRef} className={cn(!open && "hidden", beside && "xl:block")}>{details}</div>
    </section>
  );
});
