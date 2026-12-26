import { Footprints, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PublicStallSummary } from "@/hooks/usePublicExhibitions";
import type { RouteOnPlan } from "./usePlannedRoute";
import { roundMetres } from "@/components/floorplan/walk/directions";
import { WALK_METRES_PER_MINUTE } from "@/components/floorplan/walk/stallInsights";

function minutes(metres: number): number {
  return Math.max(1, Math.round(metres / WALK_METRES_PER_MINUTE));
}

const label = (stall: PublicStallSummary) => stall.code ?? stall.id.slice(0, 6);

interface MyRoutePanelProps {
  planned: RouteOnPlan | null;
  /** Route stalls in other halls, shown as a note when this hall has none of them. */
  elsewhereOnly?: number;
  onRemove: (stallId: string) => void;
  onClear: () => void;
  /** Walk the route at eye height in the 3D hall (only where 3D can be drawn). */
  onWalk?: () => void;
}

/** The visitor's stops in this hall, in the order that makes the shortest walk from where they are (the entrance until they say). */
export function MyRoutePanel({ planned, elsewhereOnly = 0, onRemove, onClear, onWalk }: MyRoutePanelProps) {
  if (!planned && elsewhereOnly === 0) return null;
  if (!planned) {
    return (
      <section aria-label="My route" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">My route</h4>
          <Button type="button" size="sm" variant="ghost" onClick={onClear}>
            Clear
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Your {elsewhereOnly === 1 ? "stop is" : `${elsewhereOnly} stops are`} in another hall. Choose that hall above to see the walk.
        </p>
      </section>
    );
  }

  const { route, stops, elsewhere, unreachable } = planned;
  return (
    <section aria-label="My route" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">
          My route · {stops.length} {stops.length === 1 ? "stop" : "stops"}
        </h4>
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {route.metres > 0
          ? `About ${minutes(route.metres)} min walk from ${planned.from} (${roundMetres(route.metres)} m), in the order that keeps the walk short.`
          : "You are there already."}
      </p>
      <ol className="space-y-2">
        {stops.map((stall, i) => (
          <li key={stall.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground" aria-hidden="true">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono font-semibold">{label(stall)}</p>
              {stall.exhibitor?.name && <p className="truncate text-sm text-muted-foreground">{stall.exhibitor.name}</p>}
            </div>
            {/* The walk to this stop: from the start for the first, from the stop before for the rest. */}
            <span className="shrink-0 text-xs text-muted-foreground">{route.legs[i] > 0 ? `${roundMetres(route.legs[i] - (i > 0 ? route.legs[i - 1] : 0))} m` : "You are here"}</span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="-mr-2 h-8 w-8 shrink-0"
              aria-label={`Remove stall ${label(stall)} from my route`}
              onClick={() => onRemove(stall.id)}
            >
              <X className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ol>
      {unreachable.length > 0 && (
        <p className="text-xs text-muted-foreground">
          No aisle on the plan leads to {unreachable.map(label).join(", ")}, so {unreachable.length === 1 ? "it is" : "they are"} not in the walk.
        </p>
      )}
      {elsewhere > 0 && (
        <p className="text-xs text-muted-foreground">
          {elsewhere} more {elsewhere === 1 ? "stop is" : "stops are"} in another hall.
        </p>
      )}
      {!planned.measured && <p className="text-xs text-muted-foreground">Distances are approximate because the plan has no measured scale.</p>}
      {onWalk && route.points.length > 1 && (
        <Button type="button" variant="outline" className="w-full gap-2" onClick={onWalk}>
          <Footprints className="w-4 h-4" />
          Walk my route in 3D
        </Button>
      )}
    </section>
  );
}
