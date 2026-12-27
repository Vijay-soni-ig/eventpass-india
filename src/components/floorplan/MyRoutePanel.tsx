import { useRef } from "react";
import { Footprints, Milestone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import type { PublicStallSummary } from "@/hooks/usePublicExhibitions";
import type { RouteOnPlan } from "./usePlannedRoute";
import { roundMetres } from "@/components/floorplan/walk/directions";
import { WALK_METRES_PER_MINUTE } from "@/components/floorplan/walk/stallInsights";

function minutes(metres: number): number {
  return Math.max(1, Math.round(metres / WALK_METRES_PER_MINUTE));
}

const label = (stall: PublicStallSummary) => stall.code ?? stall.id.slice(0, 6);

interface MyRoutePanelProps {
  /** The walk to the stops of this hall still to visit; null when there are none. */
  planned: RouteOnPlan | null;
  /** Stops of this hall ticked off, the latest last. */
  visited: PublicStallSummary[];
  /** Stops still to visit in other halls. */
  elsewhere: number;
  /** Every stop of the route, in all halls, and how many of them are ticked off. */
  progress: { done: number; total: number };
  /** Stops that are on no hall's plan any more. */
  gone: string[];
  onVisitedChange: (stallId: string, visited: boolean) => void;
  onRemove: (stallIds: string[]) => void;
  onClear: () => void;
  onDirections: (stall: PublicStallSummary) => void;
  /** Walk the route at eye height in the 3D hall (only where 3D can be drawn). */
  onWalk?: () => void;
}

/**
 * The visitor's stops in this hall, in the order that makes the shortest walk from where they are (the entrance until
 * they say). Stops are ticked off as they are visited, and the walk to the rest follows.
 */
export function MyRoutePanel({ planned, visited, elsewhere, progress, gone, onVisitedChange, onRemove, onClear, onDirections, onWalk }: MyRoutePanelProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  if (progress.total === 0 && gone.length === 0) return null;
  const { route, stops, unreachable } = planned ?? { route: null, stops: [], unreachable: [] };
  const allDone = progress.total > 0 && progress.done === progress.total;
  const stopName = (stall: PublicStallSummary) => (
    <div className="min-w-0 flex-1">
      <p className="truncate font-mono font-semibold">{label(stall)}</p>
      {stall.exhibitor?.name && <p className="truncate text-sm text-muted-foreground">{stall.exhibitor.name}</p>}
    </div>
  );
  const tick = (stall: PublicStallSummary, done: boolean) => (
    <Checkbox
      checked={done}
      data-stop={stall.id}
      aria-label={`Visited stall ${label(stall)}`}
      className="h-6 w-6 scroll-my-28 before:-inset-2.5"
      onCheckedChange={() => {
        const byKeyboard = !!document.activeElement?.matches(":focus-visible");
        onVisitedChange(stall.id, !done);
        // The stop moves to the other list. A keyboard user goes on to the next one to visit, or stays with the one put back.
        window.requestAnimationFrame(() => {
          const boxes = sectionRef.current;
          const own = boxes?.querySelector<HTMLElement>(`[data-stop="${CSS.escape(stall.id)}"]`);
          const next = done ? own : boxes?.querySelector<HTMLElement>('ol [data-stop]') ?? own;
          next?.focus({ preventScroll: true });
          if (byKeyboard) next?.scrollIntoView({ block: "nearest" });
        });
      }}
    />
  );
  const removeButton = (stall: PublicStallSummary) => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="-mr-2 h-11 w-11 shrink-0"
      aria-label={`Remove stall ${label(stall)} from my route`}
      onClick={() => onRemove([stall.id])}
    >
      <X className="h-4 w-4" />
    </Button>
  );

  return (
    <section ref={sectionRef} aria-label="My route" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">
          My route · {progress.total} {progress.total === 1 ? "stop" : "stops"}
        </h4>
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>
      {/* The message stays in the page while empty, so a screen reader also hears the first tick. */}
      <div className={progress.done > 0 ? "space-y-1.5" : "sr-only"}>
        <p className="text-sm" role="status">
          {progress.done === 0 ? "" : allDone ? "Every stop visited." : `${progress.done} of ${progress.total} visited`}
        </p>
        {progress.done > 0 && <Progress value={(progress.done / progress.total) * 100} className="h-1.5" aria-label="Stops visited" />}
      </div>
      {route && stops.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {route.metres > 0
            ? `About ${minutes(route.metres)} min walk from ${planned?.from} (${roundMetres(route.metres)} m), in the order that keeps the walk short.`
            : "You are there already."}
        </p>
      )}
      {!planned && elsewhere > 0 && (
        <p className="text-sm text-muted-foreground">
          Your {progress.done > 0 ? "remaining " : ""}
          {elsewhere === 1 ? "stop is" : `${elsewhere} stops are`} in another hall. Choose that hall above to see the walk.
        </p>
      )}
      {stops.length > 0 && (
        <ol className="space-y-2" aria-label="Stops to visit">
          {stops.map((stall, i) => (
            <li key={stall.id} className="flex items-center gap-3 rounded-lg border border-border p-2 pl-3">
              {tick(stall, false)}
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground" aria-hidden="true">
                {i + 1}
              </span>
              {stopName(stall)}
              {/* The walk to this stop: from the start for the first, from the stop before for the rest. */}
              <span className="shrink-0 text-xs text-muted-foreground">
                {route && route.legs[i] > 0 ? `${roundMetres(route.legs[i] - (i > 0 ? route.legs[i - 1] : 0))} m` : "You are here"}
              </span>
              {removeButton(stall)}
            </li>
          ))}
        </ol>
      )}
      {unreachable.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            No aisle on the plan leads to {unreachable.length === 1 ? "this stop, so it is" : "these stops, so they are"} not in the walk.
          </p>
          <ul className="space-y-2" aria-label="Stops not in the walk">
            {unreachable.map((stall) => (
              <li key={stall.id} className="flex items-center gap-3 rounded-lg border border-border p-2 pl-3">
                {tick(stall, false)}
                {stopName(stall)}
                {removeButton(stall)}
              </li>
            ))}
          </ul>
        </>
      )}
      {planned && elsewhere > 0 && (
        <p className="text-xs text-muted-foreground">
          {elsewhere} more {elsewhere === 1 ? "stop is" : "stops are"} in another hall.
        </p>
      )}
      {planned && stops.length > 0 && !planned.measured && <p className="text-xs text-muted-foreground">Distances are approximate because the plan has no measured scale.</p>}
      {stops.length > 0 && (
        <div className="grid gap-2 sm:grid-flow-col sm:auto-cols-fr">
          <Button type="button" variant="outline" className="gap-2" onClick={() => onDirections(stops[0])}>
            <Milestone className="h-4 w-4" aria-hidden="true" />
            Directions to {label(stops[0])}
          </Button>
          {onWalk && route && route.points.length > 1 && (
            <Button type="button" variant="outline" className="gap-2" onClick={onWalk}>
              <Footprints className="h-4 w-4" aria-hidden="true" />
              Walk my route in 3D
            </Button>
          )}
        </div>
      )}
      {visited.length > 0 && (
        <ul className="space-y-2" aria-label="Stops visited">
          {visited.map((stall) => (
            <li key={stall.id} className="flex items-center gap-3 rounded-lg border border-border bg-muted/50 p-2 pl-3">
              {tick(stall, true)}
              {stopName(stall)}
              {removeButton(stall)}
            </li>
          ))}
        </ul>
      )}
      {gone.length > 0 && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {gone.length === 1 ? "1 stop is" : `${gone.length} stops are`} no longer on the hall map.
          </p>
          <Button type="button" size="sm" variant="ghost" className="shrink-0" onClick={() => onRemove(gone)}>
            Remove
          </Button>
        </div>
      )}
    </section>
  );
}
