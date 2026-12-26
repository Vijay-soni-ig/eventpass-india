import { distanceField, nearestWalkable, pathPoints, walkBack, type WalkGrid } from "./walkGrid";

/** How far from the pressed spot the walk may end, in grid rings: the floor in front of a stall, not across the hall. */
const NEAR_RINGS = 12;

/** The way through the aisles to a spot pressed on the floor (hall points, where the walker stands first); empty when there is none. */
export function walkTo(grid: WalkGrid, from: { x: number; z: number }, to: { x: number; z: number }): Array<{ x: number; z: number }> {
  const goal = nearestWalkable(grid, to.x, to.z, NEAR_RINGS);
  const start = nearestWalkable(grid, from.x, from.z);
  if (goal < 0 || start < 0 || goal === start) return [];
  const points = pathPoints(grid, walkBack(distanceField(grid, [goal]), start));
  return points.length ? [{ x: from.x, z: from.z }, ...points.slice(1)] : [];
}
