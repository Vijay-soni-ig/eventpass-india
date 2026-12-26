import { useMemo } from "react";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { hallOf, toCanvas, type HallPlace } from "@/components/floorplan/hallPlaces";
import { cellsAt, entranceAt } from "@/components/floorplan/walk/directions";
import { planRoute, type PlannedRoute } from "@/components/floorplan/walk/route";

export interface RouteOnPlan {
  route: PlannedRoute;
  /** Where the walk starts, in a sentence: "the entrance", "Acme (A5)". */
  from: string;
  /** The stalls in visiting order. */
  stops: PublicStallSummary[];
  /** The walk in canvas units (for the 2D map). */
  canvasPoints: Array<{ x: number; y: number }>;
  /** Visiting number per stall id (1-based). */
  numberOf: Map<string, number>;
  /** Route stalls that are in other halls' plans. */
  elsewhere: number;
  /** Route stalls in this hall that no aisle on the plan leads to. */
  unreachable: PublicStallSummary[];
  measured: boolean;
}

/** Plans the visit to the route's stalls that are in this hall, from where the visitor is (else the entrance): the order, the walk and its length. */
export function usePlannedRoute(floorPlan: PublicFloorPlan, stallIds: string[], here: HallPlace | null): RouteOnPlan | null {
  return useMemo(() => {
    const indexes = stallIds.map((id) => floorPlan.objects.findIndex((o) => o.stallId === id)).filter((i) => i >= 0);
    if (indexes.length === 0) return null;
    const { scene, grid, places } = hallOf(floorPlan);
    const fromHere = here ? planRoute(scene, indexes, grid, cellsAt(scene, grid, here.spot)) : null;
    // Somewhere no aisle leads out of: the entrance is still a walk worth showing.
    const route = fromHere?.order.length ? fromHere : planRoute(scene, indexes, grid);
    // The entrance by its name, as a plan can have several.
    const gate = route.points.length ? entranceAt(scene, route.points[0]) : null;
    const gateName = gate && places.find((p) => "element" in p.spot && "element" in gate && p.spot.element === gate.element)?.name;
    const stops = route.order.map((i) => floorPlan.objects[i].stall);
    return {
      route,
      from: here && route === fromHere ? here.name : gateName ?? "the entrance",
      stops,
      canvasPoints: toCanvas(floorPlan, scene, route.points),
      numberOf: new Map(stops.map((stall, i) => [stall.id, i + 1])),
      elsewhere: stallIds.length - indexes.length,
      unreachable: route.unreachable.map((i) => floorPlan.objects[i].stall),
      measured: scene.measured,
    };
  }, [floorPlan, stallIds, here]);
}
