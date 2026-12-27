import { buildWalkGrid, centreOf } from "@/components/floorplan/walk/walkGrid";
import type { HallScene } from "./planToScene";

/** People drawn in the hall so it looks as on the day: where they stand, not who is there. Pure, in hall metres. */
export interface Person {
  x: number;
  z: number;
  /** Which way they look: 0 faces +z, growing towards +x. */
  yaw: number;
  /** Picks the colour of the clothes. */
  look: number;
  /** Their height against an average adult's. */
  tall: number;
}

/** Free floor for each visitor, in square metres: a hall with people in it, not a crush. */
const FLOOR_EACH = 18;
const MOST_VISITORS = 130;
/** Free cells around a person, so nobody stands in a wall. */
const CLEAR_CELLS = 1;
/** Visitors this near a stall look at it. */
const LOOKS_FROM = 3.5;
/** A booth from this size on has two people working in it. */
const TWO_STAFF_FROM = 14;

/** The same numbers for the same hall each time, so nobody jumps when the plan is loaded again. */
function dice(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Visitors in the aisles, most of them near a stall. */
export function visitorsIn(scene: HallScene): Person[] {
  const grid = buildWalkGrid(scene);
  const next = dice(scene.booths.length * 97 + grid.cols * 31 + grid.rows);
  const free: number[] = [];
  for (let row = CLEAR_CELLS; row < grid.rows - CLEAR_CELLS; row += 1) {
    for (let col = CLEAR_CELLS; col < grid.cols - CLEAR_CELLS; col += 1) {
      let open = true;
      for (let r = -CLEAR_CELLS; r <= CLEAR_CELLS; r += 1) for (let c = -CLEAR_CELLS; c <= CLEAR_CELLS; c += 1) if (grid.blocked[(row + r) * grid.cols + col + c]) open = false;
      if (open) free.push(row * grid.cols + col);
    }
  }
  const wanted = Math.min(MOST_VISITORS, Math.floor((free.length * grid.cell * grid.cell) / FLOOR_EACH));
  const people: Person[] = [];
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
    if ((!atStall && next() < 0.85) || people.some((other) => Math.hypot(other.x - x, other.z - z) < 0.8)) continue;
    people.push({ x, z, yaw: atStall ? Math.atan2(stall.x - x, stall.z - z) + (next() - 0.5) * 0.8 : next() * Math.PI * 2, look: Math.floor(next() * 1000), tall: 0.92 + next() * 0.16 });
  }
  return people;
}

/** Someone from the exhibitor in each stall that has one, looking out to the aisle. */
export function staffIn(scene: HallScene, taken: (boothIndex: number) => boolean): Person[] {
  return scene.booths.flatMap((booth, i): Person[] => {
    const front = booth.fascias[0];
    if (!front || !taken(i) || Math.min(booth.width, booth.depth) < 2) return [];
    const yaw = front.rotationY;
    // Beside the middle of the stall, where neither the counter nor the screen stands.
    const at = (aside: number, look: number): Person => ({ x: booth.x + Math.cos(yaw) * aside, z: booth.z - Math.sin(yaw) * aside, yaw, look, tall: 0.95 + (look % 5) * 0.02 });
    const aside = Math.min(1.1, front.width * 0.3);
    return booth.width * booth.depth >= TWO_STAFF_FROM ? [at(aside, i * 7), at(-aside, i * 7 + 3)] : [at(i % 2 ? aside : -aside, i * 7)];
  });
}
