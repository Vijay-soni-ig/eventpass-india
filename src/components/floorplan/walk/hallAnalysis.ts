import { planToScene, type HallScene, type PlanInput } from "@/components/floorplan/three/planToScene";
import { computeHallInsights, type HallInsights } from "./stallInsights";

/** Either the 3D view's scene, or the plan itself (the scene is then built here too). */
export type InsightsInput = { scene: HallScene } | { plan: PlanInput };
export type InsightsRequest = { id: number } & InsightsInput;
export interface HallAnalysis {
  insights: HallInsights;
  /** True when the plan's scale was calibrated by the organizer, not estimated. */
  measured: boolean;
}
export type InsightsReply = { id: number; ok: true; analysis: HallAnalysis } | { id: number; ok: false };

export function analyseHall(input: InsightsInput): HallAnalysis {
  const scene = "scene" in input ? input.scene : planToScene(input.plan);
  return { insights: computeHallInsights(scene), measured: scene.measured };
}
