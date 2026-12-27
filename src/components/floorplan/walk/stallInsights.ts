import type { HallScene } from "@/components/floorplan/three/planToScene";
import { sidePoint } from "@/components/floorplan/three/planToScene";
import { buildWalkGrid, canStand, centreOf, distanceField, nearestWalkable, pathPoints, walkBack, type WalkGrid } from "./walkGrid";

/**
 * What a stall's position is worth, worked out from the plan alone:
 * - footfall: how many simulated visitor walks pass in front of it (entrances to every stall and every
 *   amenity, amenities counting more because nearly everyone goes there), ranked within the hall;
 * - walking distances to the entrance, stage, food and restrooms;
 * - its neighbours.
 * An estimate, not a measurement: it says how the layout funnels people, not how many will come.
 */

export interface StallInsight {
  /** Share of the hall's stalls with less passing traffic, 0-100. */
  percentile: number;
  band: "high" | "good" | "average" | "quiet";
  /** Walking metres; null when the plan has no such place or it cannot be reached. */
  toEntrance: number | null;
  toStage: number | null;
  toFood: number | null;
  toRestroom: number | null;
  /** Booth indices of the stalls next to this one. */
  neighbours: number[];
}

export interface HallInsights {
  stalls: StallInsight[];
  /** True when the plan marks no entrance and the middle of the front edge was assumed. */
  assumedEntrance: boolean;
  /** Entrance cells, for drawing walks. */
  grid: WalkGrid;
  entranceCells: number[];
}

/** How far in front of a stall a passer-by still sees it, in metres. */
const SEEN_WITHIN = 2.5;
/** An amenity is a destination for most visitors, so a walk to it counts this many times. */
const AMENITY_WEIGHT = 5;
const NEIGHBOUR_GAP = 1.5;
const AMENITIES = new Set(["stage", "food", "restroom", "info", "exit"]);

/** Average walking pace in a busy hall, for "2 min walk". */
export const WALK_METRES_PER_MINUTE = 60;

function bandOf(percentile: number): StallInsight["band"] {
  if (percentile >= 75) return "high";
  if (percentile >= 50) return "good";
  if (percentile >= 25) return "average";
  return "quiet";
}

function sourcesFor(scene: HallScene, grid: WalkGrid, types: string[]): number[] {
  return scene.elements
    .filter((e) => types.includes(e.type))
    .map((e) => nearestWalkable(grid, e.x, e.z))
    .filter((cell) => cell >= 0);
}

/** The walkable cell in front of a booth's front (its first open side). */
export function frontCell(scene: HallScene, grid: WalkGrid, boothIndex: number): number {
  const booth = scene.booths[boothIndex];
  const point = sidePoint(booth, booth.openSides[0] ?? "s", 0.6);
  return nearestWalkable(grid, point.x, point.z);
}

/** The plan's entrances as walkable cells; when it marks none, the middle of the hall's front (bottom) edge. */
export function entrancesOf(scene: HallScene, grid: WalkGrid): { entranceCells: number[]; assumedEntrance: boolean } {
  const marked = sourcesFor(scene, grid, ["entrance"]);
  if (marked.length > 0) return { entranceCells: marked, assumedEntrance: false };
  const front = nearestWalkable(grid, 0, scene.depth / 2 - grid.cell);
  return { entranceCells: front >= 0 ? [front] : [], assumedEntrance: true };
}

/**
 * Where a walk through the hall starts: at the first entrance, facing into the hall along an open way with
 * stall fronts beside it, so the walker sees an aisle and not one wall. `yaw` is the heading in radians, 0 facing +z (down the
 * plan), growing towards +x.
 */
export function walkStart(scene: HallScene, grid: WalkGrid): { x: number; z: number; yaw: number } {
  const [cell] = entrancesOf(scene, grid).entranceCells;
  const [x, z] = cell === undefined ? [0, 0] : centreOf(grid, cell % grid.cols, Math.floor(cell / grid.cols));
  return { x, z, yaw: openHeading(scene, grid, { x, z }, Math.hypot(x, z) < 0.5 ? Math.PI : Math.atan2(-x, -z)) };
}

/**
 * The heading to look in from a hall point: near `wanted`, along an open way with stall fronts beside it, so that nobody
 * starts with their nose against a wall.
 */
export function openHeading(scene: HallScene, grid: WalkGrid, { x, z }: { x: number; z: number }, wanted: number): number {
  let yaw = wanted;
  let best = 0;
  const fronts = frontsSeenFrom(scene, x, z);
  // Straight on first, then further and further to each side: a side way has to be clearly better to win.
  for (let turn = 0; turn <= WIDEST_TURN; turn += LOOK_STEP) {
    for (const heading of turn === 0 ? [wanted] : [wanted + turn, wanted - turn]) {
      const seen = fronts.filter((front) => Math.cos(front - heading) > IN_VIEW).length;
      const score = openMetres(grid, x, z, heading) * (0.4 + 0.6 * Math.cos(turn)) * (2 + Math.min(seen, 10));
      if (score > best + 0.01) {
        best = score;
        yaw = heading;
      }
    }
  }
  return yaw;
}

const LOOK_STEP = Math.PI / 36;
const WIDEST_TURN = Math.PI / 2;
/** Further than this, one view is as open as another. */
const OPEN_ENOUGH_METRES = 15;

/** Cosine of half the angle a walker takes in at a glance (30 degrees to each side). */
const IN_VIEW = Math.cos(Math.PI / 6);
const SEEN_FROM_METRES = 25;

/** The headings from (x, z) to every stall near enough whose front is turned towards it. */
function frontsSeenFrom(scene: HallScene, x: number, z: number): number[] {
  return scene.booths.flatMap((booth) => {
    const side = booth.openSides[0] ?? "s";
    const front = sidePoint(booth, side, 0);
    const before = sidePoint(booth, side, 1);
    const [dx, dz] = [front.x - x, front.z - z];
    const turnedHere = dx * (before.x - front.x) + dz * (before.z - front.z) < 0;
    return turnedHere && Math.hypot(dx, dz) < SEEN_FROM_METRES ? [Math.atan2(dx, dz)] : [];
  });
}

/** How far a walker can go straight ahead from (x, z), up to OPEN_ENOUGH_METRES. */
function openMetres(grid: WalkGrid, x: number, z: number, yaw: number): number {
  let metres = 0;
  while (metres < OPEN_ENOUGH_METRES && canStand(grid, x + Math.sin(yaw) * (metres + grid.cell), z + Math.cos(yaw) * (metres + grid.cell))) metres += grid.cell;
  return metres;
}

export function computeHallInsights(scene: HallScene): HallInsights {
  const grid = buildWalkGrid(scene);
  const { entranceCells, assumedEntrance } = entrancesOf(scene, grid);

  // Which booths a passer-by standing in each cell can see: cells within SEEN_WITHIN of a booth's open sides.
  const seenFrom = new Map<number, number[]>();
  scene.booths.forEach((booth, i) => {
    for (const side of booth.openSides) {
      const steps = Math.ceil(SEEN_WITHIN / grid.cell);
      for (let k = 1; k <= steps; k++) {
        const along = side === "n" || side === "s" ? booth.width : booth.depth;
        const across = Math.max(1, Math.ceil(along / grid.cell));
        for (let a = 0; a <= across; a++) {
          const t = a / across - 0.5;
          const mid = sidePoint(booth, side, k * grid.cell - grid.cell / 2);
          const centre = sidePoint(booth, side, 0);
          // Move along the side: perpendicular to the outward direction.
          const ox = mid.x - centre.x;
          const oz = mid.z - centre.z;
          const len = Math.hypot(ox, oz) || 1;
          const px = mid.x + (-oz / len) * t * along;
          const pz = mid.z + (ox / len) * t * along;
          const c = Math.floor((px + grid.width / 2) / grid.cell);
          const r = Math.floor((pz + grid.depth / 2) / grid.cell);
          if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue;
          const index = r * grid.cols + c;
          if (grid.blocked[index]) continue;
          const list = seenFrom.get(index);
          if (!list) seenFrom.set(index, [i]);
          else if (!list.includes(i)) list.push(i);
        }
      }
    }
  });

  const fronts = scene.booths.map((_, i) => frontCell(scene, grid, i));
  const destinations: Array<{ cell: number; weight: number; booth: number }> = [
    ...fronts.map((cell, booth) => ({ cell, weight: 1, booth })),
    ...scene.elements.filter((e) => AMENITIES.has(e.type)).map((e) => ({ cell: nearestWalkable(grid, e.x, e.z), weight: AMENITY_WEIGHT, booth: -1 })),
  ].filter((d) => d.cell >= 0);

  const traffic = new Float64Array(scene.booths.length);
  for (const source of entranceCells) {
    const field = distanceField(grid, [source]);
    for (const destination of destinations) {
      const seen = new Set<number>();
      for (const cell of walkBack(field, destination.cell)) {
        const booths = seenFrom.get(cell);
        if (booths) for (const b of booths) seen.add(b);
      }
      seen.delete(destination.booth);
      for (const b of seen) traffic[b] += destination.weight;
    }
  }

  const fieldTo = (types: string[]) => {
    const sources = types.includes("entrance") ? entranceCells : sourcesFor(scene, grid, types);
    return sources.length ? distanceField(grid, sources) : null;
  };
  const toEntrance = fieldTo(["entrance"]);
  const toStage = fieldTo(["stage"]);
  const toFood = fieldTo(["food"]);
  const toRestroom = fieldTo(["restroom"]);
  const read = (field: ReturnType<typeof fieldTo>, cell: number) => (field && cell >= 0 && Number.isFinite(field.dist[cell]) ? field.dist[cell] : null);

  const sorted = Array.from(traffic).sort((a, b) => a - b);
  const lowerCount = (value: number) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const cellsOfBooth: number[][] = scene.booths.map(() => []);
  grid.boothAt.forEach((booth, index) => {
    if (booth >= 0) cellsOfBooth[booth].push(index);
  });
  const neighboursOf = (i: number) => {
    const found = new Set<number>();
    const reach = Math.ceil(NEIGHBOUR_GAP / grid.cell);
    for (const index of cellsOfBooth[i]) {
      const c = index % grid.cols;
      const r = (index - c) / grid.cols;
      for (let dr = -reach; dr <= reach; dr++) {
        for (let dc = -reach; dc <= reach; dc++) {
          const nc = c + dc;
          const nr = r + dr;
          if (nc < 0 || nr < 0 || nc >= grid.cols || nr >= grid.rows) continue;
          const other = grid.boothAt[nr * grid.cols + nc];
          if (other >= 0 && other !== i) found.add(other);
        }
      }
    }
    return Array.from(found);
  };

  const stalls = scene.booths.map((_, i) => {
    const percentile = scene.booths.length > 1 ? Math.round((lowerCount(traffic[i]) / (scene.booths.length - 1)) * 100) : 100;
    const cell = fronts[i];
    return {
      percentile,
      band: bandOf(percentile),
      toEntrance: read(toEntrance, cell),
      toStage: read(toStage, cell),
      toFood: read(toFood, cell),
      toRestroom: read(toRestroom, cell),
      neighbours: neighboursOf(i),
    };
  });

  return { stalls, assumedEntrance, grid, entranceCells };
}

/** The walk from the nearest entrance to a booth's front, as hall points (entrance first). */
export function walkFromEntrance(scene: HallScene, insights: HallInsights, boothIndex: number): Array<{ x: number; z: number }> {
  const target = frontCell(scene, insights.grid, boothIndex);
  if (target < 0 || insights.entranceCells.length === 0) return [];
  const field = distanceField(insights.grid, [target]);
  let best = -1;
  for (const cell of insights.entranceCells) if (best < 0 || field.dist[cell] < field.dist[best]) best = cell;
  return pathPoints(insights.grid, walkBack(field, best));
}

/**
 * Where the camera hovers to look into a stall: straight out from the open side the visitor's walk arrives at, in the
 * air above the aisle. The name board hangs over the front (the first open side), so a walk that arrives at another side
 * is met from the corner between the two, where the board can be read. It does not have to be a walkable cell.
 */
export function viewpointFor(scene: HallScene, boothIndex: number, walk: Array<{ x: number; z: number }>, metres: number): { x: number; z: number } {
  const booth = scene.booths[boothIndex];
  const sides = booth.openSides.length ? booth.openSides : (["s"] as const);
  const arrival = walk.length >= 2 ? walk[walk.length - 2] : null;
  let best = sides[0];
  if (arrival) {
    let bestDistance = Infinity;
    for (const side of sides) {
      const point = sidePoint(booth, side, 1);
      const distance = Math.hypot(point.x - arrival.x, point.z - arrival.z);
      if (distance < bestDistance) [best, bestDistance] = [side, distance];
    }
  }
  const front = sidePoint(booth, sides[0], metres);
  if (best === sides[0]) return front;
  const beside = sidePoint(booth, best, metres);
  return { x: front.x + (beside.x - booth.x) * 0.5, z: front.z + (beside.z - booth.z) * 0.5 };
}
