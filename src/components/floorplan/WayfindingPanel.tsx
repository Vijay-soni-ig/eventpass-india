import { forwardRef, useId, useMemo } from "react";
import { ArrowUp, CornerUpLeft, CornerUpRight, Footprints, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { elementMeta } from "@/components/floorplan/floorPlanElements";
import { NEAREST, placeOptions } from "@/components/floorplan/hallPlaces";
import type { Wayfinding } from "@/components/floorplan/useWayfinding";
import { roundMetres, type DirectionStep } from "@/components/floorplan/walk/directions";
import { WALK_METRES_PER_MINUTE } from "@/components/floorplan/walk/stallInsights";
import { cn } from "@/lib/utils";

/** What the visitor asked the way to: one place, or the nearest of a kind. */
export type Destination = { placeId: string } | { nearest: string };

const STEP_ICON: Record<DirectionStep["turn"], typeof ArrowUp> = { start: ArrowUp, left: CornerUpLeft, right: CornerUpRight, arrive: MapPin };

interface WayfindingPanelProps {
  wayfinding: Wayfinding;
  /** The place the visitor chose, wherever it is; "" when they have not. */
  hereId: string;
  onHereChange: (placeId: string) => void;
  /** The hall the visitor said they are in, when it is not this one. */
  otherHall: string | null;
  destination: Destination | null;
  onDestinationChange: (destination: Destination | null) => void;
  /** Walk there at eye height in the 3D hall (only where 3D can be drawn). */
  onWalk?: () => void;
  className?: string;
}

/** Where the visitor is and how to get from there to a stall, the restrooms, food, help or the way out. */
export const WayfindingPanel = forwardRef<HTMLElement, WayfindingPanelProps>(function WayfindingPanel(
  { wayfinding, hereId, onHereChange, otherHall, destination, onDestinationChange, onWalk, className },
  ref
) {
  const pickerId = useId();
  const { places, here, directions, measured } = wayfinding;
  const options = useMemo(() => placeOptions(places), [places]);
  const nearest = NEAREST.filter((type) => places.some((p) => p.type === type));
  const wanted = !destination
    ? null
    : "placeId" in destination
      ? places.find((p) => p.id === destination.placeId)?.name
      : `the nearest ${elementMeta(destination.nearest).name.toLowerCase()}`;
  const arrived = !!directions && directions.place.id === here?.place.id;

  return (
    <section ref={ref} tabIndex={-1} aria-label="Find your way" className={cn("scroll-mb-28 space-y-3 rounded-xl border border-border bg-card p-4 focus:outline-none", className)}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">Find your way</h4>
        {destination && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onDestinationChange(null)}>
            Clear
          </Button>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:group-data-[full=true]/map:grid-cols-1">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={pickerId}>I am at</Label>
          <SearchableSelect
            id={pickerId}
            value={here ? hereId : ""}
            onValueChange={onHereChange}
            options={options}
            allLabel="The entrance"
            searchPlaceholder="The stall or place nearest you"
            emptyText="No stall or place like that in this hall."
          />
        </div>
        {nearest.length > 0 && (
          // In full screen the room over the map goes to the steps while there are any.
          <div className={cn("min-w-0 space-y-2", destination && "group-data-[full=true]/map:hidden")}>
            <p id={`${pickerId}-nearest`} className="text-sm font-medium leading-none">Take me to the nearest</p>
            <div role="group" aria-labelledby={`${pickerId}-nearest`} className="flex flex-wrap gap-2">
              {nearest.map((type) => {
                const { name, icon: Icon } = elementMeta(type);
                const active = !!destination && "nearest" in destination && destination.nearest === type;
                return (
                  <Button key={type} type="button" variant={active ? "secondary" : "outline"} aria-pressed={active} className="gap-2 px-3" onClick={() => onDestinationChange(active ? null : { nearest: type })}>
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {name}
                  </Button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {otherHall && <p className="text-sm text-muted-foreground">You are in {otherHall}. Walk over to this hall first; directions here start at its entrance.</p>}

      {/* Read out when the way changes, wherever it was asked for. */}
      <div aria-live="polite" className="space-y-3 empty:hidden">
        {!destination && <p className="text-sm text-muted-foreground">Tap a stall on the map and choose Directions to see the way there.</p>}
        {destination && !directions && (
          <p className="text-sm text-muted-foreground">
            No aisle on the plan leads from {here?.place.name ?? "the entrance"} to {wanted ?? "that stall"}.
          </p>
        )}
        {arrived && <p className="text-sm text-muted-foreground">You are at {directions.place.name} already.</p>}
        {directions && !arrived && (
          <>
            <p className="text-sm">
              <span className="font-medium">To {directions.place.name}</span>
              <span className="text-muted-foreground"> · about {Math.max(1, Math.round(directions.metres / WALK_METRES_PER_MINUTE))} min walk ({roundMetres(directions.metres)} m)</span>
            </p>
            <ol className="space-y-2">
              {directions.steps.map((step, i) => {
                const Icon = STEP_ICON[step.turn];
                return (
                  <li key={i} className="flex items-start gap-3 text-sm">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 break-words">{step.text}</span>
                  </li>
                );
              })}
            </ol>
            {!measured && <p className="text-xs text-muted-foreground">Distances are approximate because the plan has no measured scale.</p>}
          </>
        )}
      </div>
      {onWalk && directions && !arrived && directions.points.length > 1 && (
        <Button type="button" variant="outline" className="w-full gap-2" onClick={onWalk}>
          <Footprints className="h-4 w-4" aria-hidden="true" />
          Walk there in 3D
        </Button>
      )}
    </section>
  );
});
