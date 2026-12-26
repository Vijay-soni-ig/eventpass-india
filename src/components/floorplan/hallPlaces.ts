import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import type { SearchableOption } from "@/lib/searchOptions";
import { elementMeta } from "@/components/floorplan/floorPlanElements";
import { planToScene, type HallScene } from "@/components/floorplan/three/planToScene";
import type { Spot } from "@/components/floorplan/walk/directions";
import { buildWalkGrid, type WalkGrid } from "@/components/floorplan/walk/walkGrid";

/** Somewhere on a plan a visitor can be at or go to: a stall, an entrance, the food court. */
export interface HallPlace {
  /** The stall's id, or the element's. */
  id: string;
  /** "stall", or the element's type. */
  type: string;
  /** As a choice in a list: "Main gate", "Acme". */
  label: string;
  /** In a sentence: "Main gate", "the food court", "Acme (A5)". */
  name: string;
  /** Beside the choice in a list: the stall number. */
  hint?: string;
  spot: Spot;
}

export interface Hall {
  scene: HallScene;
  grid: WalkGrid;
  places: HallPlace[];
}

/** Things on a plan that are not places to be at or go to. */
const NOT_PLACES = new Set(["aisle", "label", "pillar"]);

/** The kinds of place a visitor asks the nearest of, in the order they are offered. */
export const NEAREST = ["restroom", "food", "info", "exit"] as const;

const stallNumber = (stall: { id: string; code: string | null }) => stall.code ?? stall.id.slice(0, 6);

/** Whether a stall or other place, by its id, is on this plan and somebody can be at it. */
export function hasPlace(plan: PublicFloorPlan, id: string): boolean {
  return plan.objects.some((o) => o.stallId === id) || !!plan.elements?.some((e) => e.id === id && !NOT_PLACES.has(e.type));
}

/** Every place on the plan: entrances first, then the other services, then stalls by number. */
export function placesOn(plan: PublicFloorPlan, scene: HallScene): HallPlace[] {
  const elements = plan.elements ?? [];
  const names = new Map<string, number>();
  const labelOf = (e: { type: string; label: string | null }) => e.label?.trim() || elementMeta(e.type).name;
  for (const e of elements) if (!NOT_PLACES.has(e.type)) names.set(labelOf(e), (names.get(labelOf(e)) ?? 0) + 1);

  /** The nearest stall's number, to tell two "Entrance"s apart. */
  const nearStall = (index: number) => {
    const at = scene.elements[index];
    let best = -1;
    let nearest = Infinity;
    scene.booths.forEach((booth, i) => {
      const d = Math.hypot(booth.x - at.x, booth.z - at.z);
      if (d < nearest) [best, nearest] = [i, d];
    });
    return best >= 0 ? stallNumber(plan.objects[best].stall) : null;
  };

  const services = elements.flatMap((e, element): HallPlace[] => {
    if (NOT_PLACES.has(e.type)) return [];
    const label = labelOf(e);
    const near = (names.get(label) ?? 0) > 1 ? nearStall(element) : null;
    const suffix = near ? ` near ${near}` : "";
    return [{ id: e.id, type: e.type, label: label + suffix, name: (e.label?.trim() || `the ${label.toLowerCase()}`) + suffix, spot: { element } }];
  });
  const byNumber = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const stalls = plan.objects
    .map(({ stall }, booth): HallPlace => {
      const number = stallNumber(stall);
      return stall.exhibitor
        ? { id: stall.id, type: "stall", label: stall.exhibitor.name, name: `${stall.exhibitor.name} (${number})`, hint: number, spot: { booth } }
        : { id: stall.id, type: "stall", label: `Stall ${number}`, name: `Stall ${number}`, spot: { booth } };
    })
    .sort((a, b) => byNumber.compare(a.hint ?? a.label.slice(6), b.hint ?? b.label.slice(6)));
  return [...services.filter((p) => p.type === "entrance"), ...services.filter((p) => p.type !== "entrance"), ...stalls];
}

/** What a visitor can say they are next to, searched by company, stall number or kind of place. */
export function placeOptions(places: HallPlace[]): SearchableOption[] {
  return places.map((place) => ({
    value: place.id,
    label: place.label,
    hint: place.hint,
    // The number as printed and without its dash, as people type both "A-12" and "A12".
    keywords: place.type === "stall" ? [place.hint ?? place.label.slice(6)].flatMap((n) => [n, n.replace(/[^\p{L}\p{N}]+/gu, "")]) : [elementMeta(place.type).name],
  }));
}

const halls = new WeakMap<PublicFloorPlan, Hall>();

/** The plan as a hall to walk through, worked out once per plan. */
export function hallOf(plan: PublicFloorPlan): Hall {
  let hall = halls.get(plan);
  if (!hall) {
    const scene = planToScene(plan);
    hall = { scene, grid: buildWalkGrid(scene), places: placesOn(plan, scene) };
    halls.set(plan, hall);
  }
  return hall;
}

/** Hall points (metres) in the plan's own units, for the 2D map. */
export function toCanvas(plan: PublicFloorPlan, scene: HallScene, points: Array<{ x: number; z: number }>): Array<{ x: number; y: number }> {
  const mpu = scene.metresPerUnit || 1;
  const halfW = Number(plan.canvasWidth) / 2;
  const halfH = Number(plan.canvasHeight) / 2;
  return points.map((p) => ({ x: p.x / mpu + halfW, y: p.z / mpu + halfH }));
}
