import { useMemo } from "react";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { planToScene } from "@/components/floorplan/three/planToScene";
import { planRoute, type PlannedRoute } from "@/components/floorplan/walk/route";

export interface RouteOnPlan {
  route: PlannedRoute;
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

/** Plans the visit to the route's stalls that are in this hall: the order, the walk and its length. */
export function usePlannedRoute(floorPlan: PublicFloorPlan, stallIds: string[]): RouteOnPlan | null {
  return useMemo(() => {
    const indexes = stallIds.map((id) => floorPlan.objects.findIndex((o) => o.stallId === id)).filter((i) => i >= 0);
    if (indexes.length === 0) return null;
    const scene = planToScene(floorPlan);
    const route = planRoute(scene, indexes);
    const mpu = scene.metresPerUnit || 1;
    const halfW = Number(floorPlan.canvasWidth) / 2;
    const halfH = Number(floorPlan.canvasHeight) / 2;
    const stops = route.order.map((i) => floorPlan.objects[i].stall);
    return {
      route,
      stops,
      canvasPoints: route.points.map((p) => ({ x: p.x / mpu + halfW, y: p.z / mpu + halfH })),
      numberOf: new Map(stops.map((stall, i) => [stall.id, i + 1])),
      elsewhere: stallIds.length - indexes.length,
      unreachable: route.unreachable.map((i) => floorPlan.objects[i].stall),
      measured: scene.measured,
    };
  }, [floorPlan, stallIds]);
}
