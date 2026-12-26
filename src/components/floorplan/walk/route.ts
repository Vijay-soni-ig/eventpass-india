import type { HallScene } from "@/components/floorplan/three/planToScene";
import { buildWalkGrid, distanceField, pathPoints, walkBack, type DistanceField, type WalkGrid } from "./walkGrid";
import { entrancesOf, frontCell } from "./stallInsights";

/**
 * "My route": the order to visit a visitor's chosen stalls so the walk is short, starting at the entrance or where they are.
 * Distances are real walking distances along the aisles (the walk grid), not straight lines.
 */
export interface PlannedRoute {
  /** Booth indexes in visiting order (stalls that cannot be reached are left out). */
  order: number[];
  /** The whole walk as hall points, the start first. */
  points: Array<{ x: number; z: number }>;
  /** Walking metres from the start to each stop in turn (same length as `order`). */
  legs: number[];
  metres: number;
  /** Booth indexes that no aisle leads to. */
  unreachable: number[];
}

/** Total length of an open path through `order` (indexes into `d`, 0 being the start). */
function pathLength(order: number[], d: number[][]): number {
  let total = 0;
  for (let i = 1; i < order.length; i++) total += d[order[i - 1]][order[i]];
  return total;
}

/**
 * Visiting order over a distance matrix where node 0 is the fixed start: nearest neighbour, then 2-opt (reversing
 * any stretch of the path that makes it shorter) until nothing improves. The path is open: it ends at the last stop.
 */
export function orderStops(d: number[][]): number[] {
  const n = d.length;
  if (n <= 1) return [0];
  const order = [0];
  const left = new Set(Array.from({ length: n - 1 }, (_, i) => i + 1));
  while (left.size) {
    const from = order[order.length - 1];
    let best = -1;
    for (const next of left) if (best < 0 || d[from][next] < d[from][best]) best = next;
    order.push(best);
    left.delete(best);
  }
  let improved = true;
  let rounds = 0;
  while (improved && rounds++ < 50) {
    improved = false;
    for (let i = 1; i < order.length - 1; i++) {
      for (let k = i + 1; k < order.length; k++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        if (pathLength(candidate, d) < pathLength(order, d) - 1e-6) {
          order.splice(0, order.length, ...candidate);
          improved = true;
        }
      }
    }
  }
  return order;
}

/** Plans the walk through the given booths, from the nearest of `starts` (cells; the plan's entrances when left out). */
export function planRoute(scene: HallScene, boothIndexes: number[], grid: WalkGrid = buildWalkGrid(scene), starts?: number[]): PlannedRoute {
  const empty: PlannedRoute = { order: [], points: [], legs: [], metres: 0, unreachable: [] };
  const unique = [...new Set(boothIndexes)].filter((i) => i >= 0 && i < scene.booths.length);
  if (unique.length === 0) return empty;

  const from = starts ?? entrancesOf(scene, grid).entranceCells;
  const startField = distanceField(grid, from);
  const cells: number[] = [];
  const stops: number[] = [];
  const unreachable: number[] = [];
  for (const booth of unique) {
    const cell = frontCell(scene, grid, booth);
    if (cell < 0 || !Number.isFinite(startField.dist[cell])) unreachable.push(booth);
    else {
      stops.push(booth);
      cells.push(cell);
    }
  }
  if (stops.length === 0) return { ...empty, unreachable };

  // Node 0 is the start; node i + 1 is stop i. One distance field per stop gives every pairwise distance.
  const fields: DistanceField[] = cells.map((cell) => distanceField(grid, [cell]));
  const n = stops.length + 1;
  const d = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < stops.length; i++) {
    d[0][i + 1] = d[i + 1][0] = startField.dist[cells[i]];
    for (let j = 0; j < stops.length; j++) if (i !== j) d[i + 1][j + 1] = fields[j].dist[cells[i]];
  }
  const order = orderStops(d).slice(1).map((node) => node - 1);

  // With several entrances, the one nearest the first stop is where the walk starts.
  const points: PlannedRoute["points"] = [];
  const legs: number[] = [];
  let walked = 0;
  let at = -1;
  for (const stop of order) {
    const field = fields[stop];
    let begin = at;
    if (begin < 0) for (const cell of from) if (begin < 0 || field.dist[cell] < field.dist[begin]) begin = cell;
    const segment = pathPoints(grid, walkBack(field, begin));
    points.push(...(points.length ? segment.slice(1) : segment));
    walked += field.dist[begin];
    legs.push(walked);
    at = cells[stop];
  }
  return { order: order.map((i) => stops[i]), points, legs, metres: walked, unreachable };
}
