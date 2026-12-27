import { useMemo } from "react";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { hallOf, toCanvas, type HallPlace } from "@/components/floorplan/hallPlaces";
import { cellsAt, facingFrom, planDirections, type Directions, type Spot } from "@/components/floorplan/walk/directions";
import { openHeading } from "@/components/floorplan/walk/stallInsights";
import { centreOf } from "@/components/floorplan/walk/walkGrid";

export interface Wayfinding {
  places: HallPlace[];
  /** Where the visitor is, when that is in this hall: the place, and the spot in front of it. */
  here: { place: HallPlace; at: { x: number; z: number; yaw: number }; canvas: { x: number; y: number } } | null;
  /** The way to the nearest place asked for; null when nothing is asked for or no aisle leads there. */
  directions: (Directions & { place: HallPlace; canvasPoints: Array<{ x: number; y: number }> }) | null;
  /** False when there are directions and the plan has no measured scale, so their distances are estimates. */
  measured: boolean;
}

/** Finds the visitor on the plan and the way from there (or from the entrance) to the nearest of the places asked for. */
export function useWayfinding(floorPlan: PublicFloorPlan, enabled: boolean, hereId: string, wantedIds: string[]): Wayfinding | null {
  const hall = useMemo(() => (enabled ? hallOf(floorPlan) : null), [floorPlan, enabled]);

  const here = useMemo<Wayfinding["here"]>(() => {
    const place = hall?.places.find((p) => p.id === hereId);
    if (!hall || !place) return null;
    // Around something solid, the side facing the middle of the hall, until a walk leaves from another side.
    const [spot] = cellsAt(hall.scene, hall.grid, place.spot)
      .map((cell) => centreOf(hall.grid, cell % hall.grid.cols, Math.floor(cell / hall.grid.cols)))
      .sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    if (!spot) return null;
    const [x, z] = spot;
    const facing = facingFrom(hall.scene, place.spot, { x, z }) ?? { x: -x, z: -z };
    return { place, at: { x, z, yaw: openHeading(hall.scene, hall.grid, { x, z }, Math.atan2(facing.x, facing.z)) }, canvas: toCanvas(floorPlan, hall.scene, [{ x, z }])[0] };
  }, [hall, floorPlan, hereId]);

  const directions = useMemo<Wayfinding["directions"]>(() => {
    if (!hall || wantedIds.length === 0) return null;
    const wanted = hall.places.filter((p) => wantedIds.includes(p.id));
    const placeAt = (spot: Spot) => hall.places.find((p) => ("booth" in spot ? "booth" in p.spot && p.spot.booth === spot.booth : "element" in p.spot && p.spot.element === spot.element));
    const found = planDirections(hall.scene, hall.grid, here?.place.spot ?? null, wanted.map((p) => p.spot), (spot) => placeAt(spot)?.name ?? "");
    const place = found && placeAt(found.to);
    return found && place ? { ...found, place, canvasPoints: toCanvas(floorPlan, hall.scene, found.points) } : null;
  }, [hall, floorPlan, here, wantedIds]);

  return useMemo(() => {
    if (!hall) return null;
    // The pin stands where the line starts.
    const [start, next] = directions?.points ?? [];
    const shown = here && directions && next ? { ...here, at: { ...start, yaw: Math.atan2(next.x - start.x, next.z - start.z) }, canvas: directions.canvasPoints[0] } : here;
    return { places: hall.places, here: shown, directions, measured: !directions || hall.scene.measured };
  }, [hall, here, directions]);
}
