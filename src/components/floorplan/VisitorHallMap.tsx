import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import PublishedFloorPlan from "@/components/PublishedFloorPlan";
import { HallPlans } from "@/components/floorplan/HallPlans";
import { SavedCopyNote } from "@/components/floorplan/SavedCopyNote";
import { hallNameOf, hasPlace } from "@/components/floorplan/hallPlaces";
import { hallSearchOptions } from "@/components/floorplan/hallMapSearch";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { useSavedHallMap } from "@/hooks/useSavedHallMap";
import { useHere } from "@/lib/hereOnMap";
import { entriesIn } from "@/lib/stageSchedule";
import type { ScheduleEntry } from "@/lib/scheduleTimeline";
import { cn } from "@/lib/utils";

/** What stays usable over the full-screen map: messages, and lists and tooltips opened from it (drawn at the end of the page). */
const ON_TOP = "[data-sonner-toaster], section[aria-live], [data-radix-portal], [data-radix-popper-content-wrapper]";

/** Makes the rest of the page unreachable, including parts that load later. Returns the function that undoes it. */
function isolate(section: HTMLElement): () => void {
  const quieted = new Set<HTMLElement>();
  const quiet = () => {
    for (let node: HTMLElement | null = section; node && node !== document.body; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement?.children ?? [])) {
        if (sibling === node || !(sibling instanceof HTMLElement) || sibling.inert) continue;
        if (sibling.matches(ON_TOP) || sibling.querySelector(ON_TOP)) continue;
        sibling.inert = true;
        quieted.add(sibling);
      }
    }
  };
  quiet();
  const observer = new MutationObserver(quiet);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    quieted.forEach((el) => (el.inert = false));
  };
}

/**
 * The visitor's hall map on the event page: who is exhibiting where, in every hall, with a search that flies to a stall.
 * "Full screen" fills the browser window with the same map rather than using the browser's own full screen, which
 * iPhones do not have for part of a page and which would hide the search list and messages.
 */
export function VisitorHallMap({ floorPlans, focus, onFindStall, exhibitionId, eventId, schedule, timeZone }: {
  floorPlans: PublicFloorPlan[];
  /** The stall asked for, from the search, the exhibitor list or a stall link; or the place a "you are here" sign stands at. */
  focus: { stallId: string; token: number } | null;
  onFindStall: (stallId: string) => void;
  exhibitionId: string;
  eventId: string;
  /** The event's schedule, for the stages on the map. */
  schedule: ScheduleEntry[];
  timeZone?: string | null;
}) {
  const [full, setFull] = useState(false);
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const options = useMemo(() => hallSearchOptions(floorPlans), [floorPlans]);
  const mappedStallIds = useMemo(() => new Set(floorPlans.flatMap((plan) => plan.objects.map((object) => object.stallId))), [floorPlans]);
  const hasStage = useMemo(() => floorPlans.some((plan) => plan.elements?.some((element) => element.type === "stage" && entriesIn(schedule, element.label).length > 0)), [floorPlans, schedule]);
  const { from, saved } = useSavedHallMap(eventId, exhibitionId, floorPlans);
  const hereId = useHere(exhibitionId);
  const hereHall = hereId ? floorPlans.find((plan) => hasPlace(plan, hereId)) : undefined;

  useEffect(() => {
    const section = sectionRef.current;
    if (!full || !section) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const release = isolate(section);
    // Esc first ends a walk or closes the search list; those mark the key as used, some of them after this runs. A
    // stall's tooltip marks it too, but is not something to close on its own.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // A list that is only just opening does not mark the key yet; the map still stays full screen behind it.
      const listOpen = !!section.querySelector('[role="combobox"][aria-expanded="true"]');
      const onlyTooltip = !!document.querySelector('[role="tooltip"]');
      window.setTimeout(() => {
        if (listOpen) return;
        if (!event.defaultPrevented || onlyTooltip) setFull(false);
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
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
      {...(full ? { role: "dialog", "aria-label": "Hall map, full screen" } : {})}
      className={full
        ? "group/map fixed inset-0 z-50 !mt-0 space-y-3 overflow-y-auto overscroll-contain bg-card px-3 pb-3 md:px-4 md:pb-4"
        : "group/map min-w-0 scroll-mt-44 short:scroll-mt-4 space-y-4 rounded-xl border bg-card p-4 md:p-6"}
    >
      <div className={cn("flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between", full && "sticky top-0 z-30 bg-card pb-1 pt-3")}>
        <div className={full ? "hidden sm:block" : undefined}>
          <h3 className="text-xl font-semibold text-foreground">Hall map</h3>
          <p className="text-sm text-muted-foreground">Tap a stall to see who is exhibiting there{hasStage && ", or a stage to see what is on"}.{saved && from === null && " Saved on this device, so it also opens without internet."}</p>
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
      <SavedCopyNote from={from} what="map" hint="Search, directions and your route still work." />
      <HallPlans floorPlans={floorPlans} focusStallId={focus?.stallId} focusToken={focus?.token} visitor>
        {(plan) => <PublishedFloorPlan floorPlan={plan} focusStall={focus} visitor schedule={schedule} timeZone={timeZone} mappedStallIds={mappedStallIds} exhibitionId={exhibitionId} eventId={eventId} otherHall={hereHall && hereHall.id !== plan.id ? hallNameOf(hereHall) : null} />}
      </HallPlans>
    </div>
  );
}
