import { compareStallCodes } from "@/lib/stallCodes";
import type { Stall } from "@/types/exhibitor";

/** The three views of a hall's floor plan. The view lives in the URL (?view=) like the hall does. */
export type FloorPlanView = "editor" | "preview" | "live";

/**
 * The view to show: the one in the URL when it can be shown for this hall, otherwise the editor.
 * Live needs a published plan, so a hall without one never opens on an empty Live view.
 */
export function floorPlanView(param: string | null, hasPublished: boolean): FloorPlanView {
  if (param === "preview") return "preview";
  if (param === "live" && hasPublished) return "live";
  return "editor";
}

/**
 * Stalls that exhibitors have reserved or bought on the live plan but that the draft no longer places.
 * Publishing the draft would take them off the map, so the server refuses it; the editor says so first.
 */
export function bookedStallsMissing(
  stalls: Pick<Stall, "id" | "code" | "status">[],
  liveStallIds: ReadonlySet<string>,
  draftStallIds: ReadonlySet<string>
): string[] {
  return stalls
    .filter((stall) => (stall.status === "reserved" || stall.status === "sold") && liveStallIds.has(stall.id) && !draftStallIds.has(stall.id))
    .map((stall) => stall.code ?? "without a code")
    .sort(compareStallCodes);
}

/** "A-1, A-2 and 3 more" */
export function listCodes(codes: string[], max = 5): string {
  if (codes.length <= max) return codes.join(", ");
  return `${codes.slice(0, max).join(", ")} and ${codes.length - max} more`;
}

/** Only the stalls on this hall's map: the live view's counts and activity are about the map on screen. */
export function stallsOnMap<T extends { id: string }>(stalls: T[], placedStallIds: ReadonlySet<string>): T[] {
  return stalls.filter((stall) => placedStallIds.has(stall.id));
}
