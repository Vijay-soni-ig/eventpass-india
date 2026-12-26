import type { HallScene, Placed } from "@/components/floorplan/three/planToScene";
import { centreOf, distanceField, forCellsIn, nearestWalkable, pathPoints, walkBack, type WalkGrid } from "./walkGrid";
import { entrancesOf, frontCell } from "./stallInsights";

/**
 * "How do I get there from here": the walk between two places in one hall, in plain steps a visitor can follow by
 * looking around ("At Acme (A5), turn left and walk 20 m"). Pure: hall metres, x to the right and z down the plan.
 */

type Point = { x: number; z: number };

/** Where a walk starts or ends: a booth, or something else on the plan (an entrance, the restrooms, the info desk). */
export type Spot = { booth: number } | { element: number };

export interface DirectionStep {
  turn: "start" | "left" | "right" | "arrive";
  text: string;
}

export interface Directions {
  /** The walk as hall points, start first. */
  points: Point[];
  metres: number;
  steps: DirectionStep[];
  /** Which of the asked-for places was the nearest. */
  to: Spot;
}

/** Bends smaller than this are part of walking along; larger ones are a turn worth saying. */
const TURN_DEGREES = 40;
/** Wobbles in the walk narrower than this are not bends at all. */
const WOBBLE_METRES = 1;
/** How near a corner something has to be to be named there. */
const LANDMARK_METRES = 3;
/** An entrance this near the edge of the hall is walked in through, facing inwards. */
const EDGE_METRES = 4;

/** Distances people can judge by eye: to 5 m, then to 10 m. */
export function roundMetres(metres: number): number {
  return metres < 100 ? Math.max(5, Math.round(metres / 5) * 5) : Math.round(metres / 10) * 10;
}

const walkText = (metres: number) => (metres < 3 ? "take a few steps" : `walk ${roundMetres(metres)} m`);

/** Metres from a point to the edge of a (turned) box; 0 inside it. */
function distanceTo(box: Placed, p: Point): number {
  const dx = p.x - box.x;
  const dz = p.z - box.z;
  const c = Math.cos(box.rotationY);
  const s = Math.sin(box.rotationY);
  return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - box.width / 2), Math.max(0, Math.abs(dx * s + dz * c) - box.depth / 2));
}

/** Degrees from heading `a` to heading `b`: negative to the left, positive to the right, for someone walking along `a`. */
function turnBetween(a: Point, b: Point): number {
  return (Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z) * 180) / Math.PI;
}

const between = (a: Point, b: Point): Point => ({ x: b.x - a.x, z: b.z - a.z });
const length = (p: Point) => Math.hypot(p.x, p.z);

/** The same line with its small wobbles taken out (Douglas-Peucker). */
function smooth(points: Point[]): Point[] {
  if (points.length <= 2) return points;
  const a = points[0];
  const b = points[points.length - 1];
  const line = between(a, b);
  const size = length(line);
  let far = 0;
  let furthest = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const v = between(a, points[i]);
    const off = size > 0 ? Math.abs(line.x * v.z - line.z * v.x) / size : length(v);
    if (off > furthest) [far, furthest] = [i, off];
  }
  if (furthest <= WOBBLE_METRES) return [a, b];
  return [...smooth(points.slice(0, far + 1)).slice(0, -1), ...smooth(points.slice(far))];
}

/** The cells somebody at this place can be standing on: in front of a booth, in a doorway, around a food court. */
export function cellsAt(scene: HallScene, grid: WalkGrid, spot: Spot): number[] {
  if ("booth" in spot) {
    const cell = frontCell(scene, grid, spot.booth);
    return cell >= 0 ? [cell] : [];
  }
  const element = scene.elements[spot.element];
  const centre = nearestWalkable(grid, element.x, element.z);
  // Open floor (an entrance): its middle. Something solid: whichever side the walk comes from.
  if (centre >= 0 && distanceTo(element, pointOf(grid, centre)) === 0) return [centre];
  const around: number[] = [];
  forCellsIn(grid, element, grid.cell * 1.5, (cell) => {
    if (!grid.blocked[cell]) around.push(cell);
  });
  return around.length ? around : centre >= 0 ? [centre] : [];
}

function pointOf(grid: WalkGrid, cell: number): Point {
  const [x, z] = centreOf(grid, cell % grid.cols, Math.floor(cell / grid.cols));
  return { x, z };
}

/** Which way somebody at the start is taken to be looking: out of the stall, or into the hall from its edge. */
export function facingFrom(scene: HallScene, spot: Spot | null, at: Point): Point | null {
  if (spot) {
    if ("booth" in spot) return between(scene.booths[spot.booth], at);
    if (scene.elements[spot.element].type !== "entrance") return null;
  }
  const right = scene.width / 2 - at.x;
  const left = at.x + scene.width / 2;
  const bottom = scene.depth / 2 - at.z;
  const top = at.z + scene.depth / 2;
  const nearest = Math.min(right, left, bottom, top);
  if (nearest > EDGE_METRES) return null;
  if (nearest === bottom) return { x: 0, z: -1 };
  if (nearest === top) return { x: 0, z: 1 };
  return nearest === left ? { x: 1, z: 0 } : { x: -1, z: 0 };
}

/** The entrance a walk that starts at a hall point comes in through; null when the plan marks none. */
export function entranceAt(scene: HallScene, at: Point): Spot | null {
  let best: Spot | null = null;
  let nearest = Infinity;
  scene.elements.forEach((e, element) => {
    if (e.type !== "entrance") return;
    const d = distanceTo(e, at);
    if (d < nearest) [best, nearest] = [{ element }, d];
  });
  return best;
}

const sameSpot = (a: Spot | null, b: Spot) => !!a && ("booth" in a ? "booth" in b && a.booth === b.booth : "element" in b && a.element === b.element);

/**
 * The shortest walk from `from` (the plan's entrances when null) to the nearest of `to`, or null when no aisle on the
 * plan leads there. `nameOf` names a place the way the visitor sees it.
 */
export function planDirections(scene: HallScene, grid: WalkGrid, from: Spot | null, to: Spot[], nameOf: (spot: Spot) => string): Directions | null {
  const starts = from ? cellsAt(scene, grid, from) : entrancesOf(scene, grid).entranceCells;
  const field = distanceField(grid, starts);
  let goal = -1;
  let reached: Spot | null = null;
  for (const spot of to) {
    for (const cell of cellsAt(scene, grid, spot)) {
      if (Number.isFinite(field.dist[cell]) && (goal < 0 || field.dist[cell] < field.dist[goal])) [goal, reached] = [cell, spot];
    }
  }
  if (goal < 0 || !reached) return null;
  const points = pathPoints(grid, walkBack(field, goal).reverse());
  return { points, metres: field.dist[goal], to: reached, steps: stepsAlong(scene, from ?? entranceAt(scene, points[0]), reached, points, nameOf) };
}

function stepsAlong(scene: HallScene, from: Spot | null, to: Spot, points: Point[], nameOf: (spot: Spot) => string): DirectionStep[] {
  const target = "booth" in to ? scene.booths[to.booth] : scene.elements[to.element];
  const line = smooth(points);

  /** The nearest thing at a corner that has a name of its own and is not where the walk starts or ends. */
  const landmark = (at: Point): string | null => {
    let best: Spot | null = null;
    let nearest = LANDMARK_METRES;
    const consider = (spot: Spot, box: Placed) => {
      if (sameSpot(from, spot) || sameSpot(to, spot)) return;
      const d = distanceTo(box, at);
      if (d < nearest) [best, nearest] = [spot, d];
    };
    scene.elements.forEach((e, element) => {
      if (e.type !== "aisle" && e.type !== "label" && e.type !== "pillar") consider({ element }, e);
    });
    scene.booths.forEach((b, booth) => consider({ booth }, b));
    return best ? nameOf(best) : null;
  };

  // Straight stretches: a new one starts at a clear bend, or where small bends have added up to one.
  const stretches: Array<{ start: Point; heading: Point; latest: Point; metres: number; turn: number }> = [];
  for (let i = 1; i < line.length; i++) {
    const heading = between(line[i - 1], line[i]);
    const metres = length(heading);
    if (metres === 0) continue;
    const last = stretches[stretches.length - 1];
    const bend = last ? turnBetween(last.latest, heading) : 0;
    const turn = last && Math.abs(bend) < TURN_DEGREES ? turnBetween(last.heading, heading) : bend;
    if (last && Math.abs(turn) < TURN_DEGREES) {
      last.metres += metres;
      last.latest = heading;
    } else stretches.push({ start: line[i - 1], heading, latest: heading, metres, turn });
  }

  const steps: DirectionStep[] = [];
  const startName = from ? nameOf(from) : "the entrance";
  stretches.forEach((stretch, i) => {
    if (i > 0) {
      const side = stretch.turn < 0 ? "left" : "right";
      const near = landmark(stretch.start);
      steps.push({ turn: side, text: `${near ? `At ${near}, turn` : "Turn"} ${side} and ${walkText(stretch.metres)}.` });
      return;
    }
    const facing = facingFrom(scene, from, stretch.start);
    const turn = facing ? turnBetween(facing, stretch.heading) : null;
    const lead = from && "booth" in from ? `With ${startName} behind you,` : `From ${startName},`;
    if (turn === null) {
      const next = stretches[1] ? landmark(stretches[1].start) : nameOf(to);
      steps.push({ turn: "start", text: `${lead} ${walkText(stretch.metres)}${next ? ` towards ${next}` : ""}.` });
    } else if (Math.abs(turn) < TURN_DEGREES) steps.push({ turn: "start", text: `${lead} ${walkText(stretch.metres)} straight ahead.` });
    else steps.push({ turn: turn < 0 ? "left" : "right", text: `${lead} turn ${turn < 0 ? "left" : "right"} and ${walkText(stretch.metres)}.` });
  });

  const end = line[line.length - 1];
  const heading = stretches[stretches.length - 1]?.latest;
  const aside = heading ? turnBetween(heading, between(end, target)) : 0;
  const where = !heading ? "right here" : Math.abs(aside) < TURN_DEGREES ? "straight ahead" : `on your ${aside < 0 ? "left" : "right"}`;
  // Standing in the doorway itself, there is nothing beside you to look for.
  const onIt = distanceTo(target, end) === 0;
  steps.push({ turn: "arrive", text: onIt ? `You are at ${nameOf(to)}.` : `You will see ${nameOf(to)} ${where}.` });
  return steps;
}
