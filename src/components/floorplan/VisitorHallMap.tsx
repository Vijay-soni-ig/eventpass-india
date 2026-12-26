import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import PublishedFloorPlan from "@/components/PublishedFloorPlan";
import { HallPlans } from "@/components/floorplan/HallPlans";
import { hallSearchOptions } from "@/components/floorplan/hallMapSearch";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";

/** Makes everything else in the page's main area, and what sits beside it, unreachable. Returns the function that undoes it. */
function isolate(section: HTMLElement): () => void {
  const quieted: HTMLElement[] = [];
  for (let node: HTMLElement | null = section; node && node !== document.body; node = node.parentElement) {
    for (const sibling of Array.from(node.parentElement?.children ?? [])) {
      if (sibling === node || !(sibling instanceof HTMLElement) || sibling.inert) continue;
      sibling.inert = true;
      quieted.push(sibling);
    }
    // Above the page sit the cookie notice and the messages, which stay usable.
    if (node.tagName === "MAIN") break;
  }
  return () => quieted.forEach((el) => (el.inert = false));
}

/**
 * The visitor's hall map on the event page: who is exhibiting where, in every hall, with a search that flies to a stall.
 * "Full screen" fills the browser window with the same map rather than using the browser's own full screen, which
 * iPhones do not have for part of a page and which would hide the search list and messages.
 */
export function VisitorHallMap({ floorPlans, focus, onFindStall, exhibitionId, eventId }: {
  floorPlans: PublicFloorPlan[];
  /** The stall asked for, from the search, the exhibitor list or a stall link. */
  focus: { stallId: string; token: number } | null;
  onFindStall: (stallId: string) => void;
  exhibitionId: string;
  eventId: string;
}) {
  const [full, setFull] = useState(false);
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const options = useMemo(() => hallSearchOptions(floorPlans), [floorPlans]);

  useEffect(() => {
    const section = sectionRef.current;
    if (!full || !section) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const release = isolate(section);
    // Esc first ends a walk or closes the search list; those mark the key as used, some of them after this runs.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") window.setTimeout(() => !event.defaultPrevented && setFull(false));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      release();
      root.style.overflow = overflow;
      // The page was shorter while the map was out of it, so its scroll position may have moved.
      window.requestAnimationFrame(() => section.scrollIntoView({ block: "start" }));
    };
  }, [full]);

  return (
    <div
      ref={sectionRef}
      id="hall-map"
      data-full={full}
      {...(full ? { role: "dialog", "aria-modal": true, "aria-label": "Hall map, full screen" } : {})}
      className={full
        ? "group/map fixed inset-0 z-50 !mt-0 space-y-3 overflow-y-auto bg-card p-3 md:p-4"
        : "group/map min-w-0 scroll-mt-44 space-y-4 rounded-xl border bg-card p-4 md:p-6"}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className={full ? "hidden sm:block" : undefined}>
          <h3 className="text-xl font-semibold text-foreground">Hall map</h3>
          <p className="text-sm text-muted-foreground">Tap a stall to see who is exhibiting there.</p>
        </div>
        {/* A grid on phones: its first column may shrink, so a long placeholder never widens the page. */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex">
          {/* A jump, not a choice that is kept: it opens the right hall and flies to the stall, in 2D or 3D. */}
          <SearchableSelect
            value=""
            onValueChange={onFindStall}
            options={options}
            aria-label="Find a company, product or stall on the map"
            placeholder="Find a company, product or stall"
            searchPlaceholder="Company, product or stall number"
            emptyText="No exhibitor, product or stall like that."
            className="sm:w-72"
          />
          {/* One button that keeps its place (and keyboard focus) while its label switches. */}
          <Button type="button" variant="outline" className="shrink-0 gap-2 px-3" aria-label={full ? "Close full screen" : "Full screen"} onClick={() => setFull(!full)}>
            {full ? <Minimize2 className="h-4 w-4" aria-hidden="true" /> : <Maximize2 className="h-4 w-4" aria-hidden="true" />}
            <span className="hidden sm:inline">{full ? "Close" : "Full screen"}</span>
          </Button>
        </div>
      </div>
      <HallPlans floorPlans={floorPlans} focusStallId={focus?.stallId} focusToken={focus?.token} visitor>
        {(plan) => <PublishedFloorPlan floorPlan={plan} focusStall={focus} visitor exhibitionId={exhibitionId} eventId={eventId} />}
      </HallPlans>
    </div>
  );
}
