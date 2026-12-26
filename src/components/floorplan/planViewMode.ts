import { useCallback, useState } from "react";

export type PlanViewMode = "2d" | "3d";

const KEY = "floorPlanView";

export function readPlanViewMode(): PlanViewMode {
  try {
    return window.localStorage.getItem(KEY) === "3d" ? "3d" : "2d";
  } catch {
    return "2d";
  }
}

export function writePlanViewMode(mode: PlanViewMode) {
  try {
    if (mode === "3d") window.localStorage.setItem(KEY, mode);
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage blocked (private mode): the choice lasts as long as this map.
  }
}

/**
 * 2D or 3D for a floor plan, starting from what this person last chose on the switch, so another hall (or the next
 * visit) opens the same way. `choose` is for the switch and is remembered; `show` is for the page opening 3D itself
 * (a replay, a guided walk), which is not a choice.
 */
export function usePlanViewMode(): { mode: PlanViewMode; choose: (mode: PlanViewMode) => void; show: (mode: PlanViewMode) => void } {
  const [mode, setMode] = useState<PlanViewMode>(readPlanViewMode);
  const choose = useCallback((next: PlanViewMode) => {
    writePlanViewMode(next);
    setMode(next);
  }, []);
  return { mode, choose, show: setMode };
}
