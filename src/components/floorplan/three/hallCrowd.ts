import { buildWalkGrid, centreOf, type WalkGrid } from "@/components/floorplan/walk/walkGrid";
import type { Pose } from "./figures";
import type { HallScene } from "./planToScene";

/** People drawn in the hall so it looks as on the day: where they stand, not who is there. Pure, in hall metres. */
export interface Person {
  x: number;
  z: number;
  /** Which way they look: 0 faces +z, growing towards +x. */
  yaw: number;
  /** Picks clothes, hair and skin. */
  look: number;
  /** Their height against an average adult's. */
  tall: number;
  pose: Pose;
}

/** Free floor for each visitor, in square metres: a hall with people in it, not a crush. */
const FLOOR_EACH = 18;
const MOST_VISITORS = 130;
/** Free cells around a person, so nobody stands in a wall. */
const CLEAR_CELLS = 1;
/** Visitors this near a stall look at it. */
const LOOKS_FROM = 3.5;
/** Nobody stands closer to someone else than this. */
const APART = 0.8;
/** A booth from this size on has two people working in it. */
export const TWO_STAFF_FROM = 14;
const LOOKING: Pose[] = ["stand", "stand", "talk", "phone", "bag"];
const CHATTING: Pose[] = ["talk", "stand", "bag"];

/** The same numbers for the same hall each time, so nobody jumps when the plan is loaded again. */
function dice(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Visitors in the aisles, most of them near a stall: alone or two or three together, looking, talking or walking on. */
export function visitorsIn(scene: HallScene): Person[] {
  const grid = buildWalkGrid(scene);
  const next = dice(scene.booths.length * 97 + grid.cols * 31 + grid.rows);
  const isFree = (x: number, z: number) => {
    const [col, row] = [Math.floor((x + grid.width / 2) / grid.cell), Math.floor((z + grid.depth / 2) / grid.cell)];
    if (col < CLEAR_CELLS || row < CLEAR_CELLS || col >= grid.cols - CLEAR_CELLS || row >= grid.rows - CLEAR_CELLS) return false;
    for (let r = -CLEAR_CELLS; r <= CLEAR_CELLS; r += 1) for (let c = -CLEAR_CELLS; c <= CLEAR_CELLS; c += 1) if (grid.blocked[(row + r) * grid.cols + col + c]) return false;
    return true;
  };
  const free: number[] = [];
  for (let cell = 0; cell < grid.cols * grid.rows; cell += 1) if (isFree(...centreOf(grid, cell % grid.cols, Math.floor(cell / grid.cols)))) free.push(cell);
  const wanted = Math.min(MOST_VISITORS, Math.floor((free.length * grid.cell * grid.cell) / FLOOR_EACH));
  const people: Person[] = [];
  /** Lets someone stand there when there is room for them. */
  const add = (x: number, z: number, yaw: number, poses: Pose[]) => {
    if (people.length >= wanted || !isFree(x, z) || people.some((other) => Math.hypot(other.x - x, other.z - z) < APART)) return;
    people.push({ x, z, yaw, look: Math.floor(next() * 1000), tall: 0.92 + next() * 0.14, pose: poses[Math.floor(next() * poses.length)] });
  };
  for (let tries = 0; people.length < wanted && tries < wanted * 6; tries += 1) {
    const cell = free[Math.floor(next() * free.length)];
    const [x, z] = centreOf(grid, cell % grid.cols, Math.floor(cell / grid.cols));
    let near = Infinity;
    let stall = scene.booths[0];
    for (const booth of scene.booths) {
      const away = Math.hypot(booth.x - x, booth.z - z);
      if (away < near) [near, stall] = [away, booth];
    }
    const atStall = stall !== undefined && near < LOOKS_FROM + Math.max(stall.width, stall.depth) / 2;
    // Far from every stall only a few people stand about.
    if (!atStall && next() < 0.85) continue;
    const kind = next();
    const company = next() < 0.45 ? 1 : next() < 0.7 ? 2 : 3;
    if (kind < 0.35) {
      // On the way along the aisle, side by side.
      const yaw = wayAlong(grid, isFree, x, z) + (next() < 0.5 ? Math.PI : 0) + (next() - 0.5) * 0.3;
      for (let i = 0; i < Math.min(2, company); i += 1) add(x + Math.cos(yaw) * i * 0.85, z - Math.sin(yaw) * i * 0.85, yaw, ["walk"]);
    } else if (atStall && kind < 0.8) {
      const yaw = Math.atan2(stall.x - x, stall.z - z);
      for (let i = 0; i < company; i += 1) {
        const aside = (i - (company - 1) / 2) * 0.86;
        add(x + Math.cos(yaw) * aside, z - Math.sin(yaw) * aside, yaw + (next() - 0.5) * 0.6, LOOKING);
      }
    } else if (company === 1) add(x, z, next() * Math.PI * 2, ["phone", "stand", "bag"]);
    else {
      // In a small circle, facing each other.
      const from = next() * Math.PI * 2;
      for (let i = 0; i < company; i += 1) {
        const at = from + (i / company) * Math.PI * 2;
        add(x + Math.sin(at) * 0.52, z + Math.cos(at) * 0.52, at + Math.PI + (next() - 0.5) * 0.3, CHATTING);
      }
    }
  }
  return people;
}

/** The direction in which someone here can walk furthest, along the plan's x or z. */
function wayAlong(grid: WalkGrid, isFree: (x: number, z: number) => boolean, x: number, z: number): number {
  const reach = (dx: number, dz: number) => {
    let steps = 0;
    for (const sign of [-1, 1]) for (let i = 1; i <= 8 && isFree(x + dx * i * sign * grid.cell, z + dz * i * sign * grid.cell); i += 1) steps += 1;
    return steps;
  };
  return reach(1, 0) >= reach(0, 1) ? Math.PI / 2 : 0;
}

/** Someone from the exhibitor in each stall that has one, looking out to the aisle. */
export function staffIn(scene: HallScene, taken: (boothIndex: number) => boolean): Person[] {
  return scene.booths.flatMap((booth, i): Person[] => {
    const front = booth.fascias[0];
    if (!front || !taken(i) || Math.min(booth.width, booth.depth) < 2) return [];
    const yaw = front.rotationY;
    // Beside the middle of the stall, where neither the counter nor the screen stands.
    const at = (aside: number, look: number): Person => ({ x: booth.x + Math.cos(yaw) * aside, z: booth.z - Math.sin(yaw) * aside, yaw: yaw - aside * 0.25, look, tall: 0.95 + (look % 5) * 0.02, pose: (["talk", "stand", "bag"] as const)[look % 3] });
    const aside = Math.min(1.1, front.width * 0.3);
    return booth.width * booth.depth >= TWO_STAFF_FROM ? [at(aside, i * 7), at(-aside, i * 7 + 3)] : [at(i % 2 ? aside : -aside, i * 7)];
  });
}
