import type { HallScene, Placed } from "@/components/floorplan/three/planToScene";

/**
 * Where people can walk in a hall: a grid of small cells over the floor, with booths, pillars, the stage and
 * service desks blocking their cells. Shortest walks use Dijkstra over the grid (8 directions, no corner cutting).
 * Pure: everything is in hall metres, the same frame as planToScene.
 */

export const CELL_METRES = 0.5;

/** Elements people walk around rather than through. */
const BLOCKING = new Set(["pillar", "stage", "restroom", "food", "info"]);

export interface WalkGrid {
  cols: number;
  rows: number;
  cell: number;
  /** Hall size in metres; the grid's corner sits at (-width / 2, -depth / 2). */
  width: number;
  depth: number;
  blocked: Uint8Array;
  /** Booth index that covers a cell, else -1. */
  boothAt: Int32Array;
}

export function inside(rect: Placed, px: number, pz: number, grow = 0): boolean {
  const dx = px - rect.x;
  const dz = pz - rect.z;
  const c = Math.cos(rect.rotationY);
  const s = Math.sin(rect.rotationY);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) <= rect.width / 2 + grow && Math.abs(lz) <= rect.depth / 2 + grow;
}

/** Calls `visit` for every cell whose centre lies in the (grown) rectangle. */
export function forCellsIn(grid: Pick<WalkGrid, "cols" | "rows" | "cell" | "width" | "depth">, rect: Placed, grow: number, visit: (index: number) => void) {
  const reach = Math.hypot(rect.width, rect.depth) / 2 + grow;
  const [c0, r0] = cellOf(grid, rect.x - reach, rect.z - reach);
  const [c1, r1] = cellOf(grid, rect.x + reach, rect.z + reach);
  for (let r = Math.max(0, r0); r <= Math.min(grid.rows - 1, r1); r++) {
    for (let c = Math.max(0, c0); c <= Math.min(grid.cols - 1, c1); c++) {
      const [x, z] = centreOf(grid, c, r);
      if (inside(rect, x, z, grow)) visit(r * grid.cols + c);
    }
  }
}

export function cellOf(grid: Pick<WalkGrid, "cell" | "width" | "depth">, x: number, z: number): [number, number] {
  return [Math.floor((x + grid.width / 2) / grid.cell), Math.floor((z + grid.depth / 2) / grid.cell)];
}

export function centreOf(grid: Pick<WalkGrid, "cell" | "width" | "depth">, col: number, row: number): [number, number] {
  return [-grid.width / 2 + (col + 0.5) * grid.cell, -grid.depth / 2 + (row + 0.5) * grid.cell];
}

export function buildWalkGrid(scene: HallScene, cell = CELL_METRES): WalkGrid {
  const cols = Math.max(1, Math.ceil(scene.width / cell));
  const rows = Math.max(1, Math.ceil(scene.depth / cell));
  const grid: WalkGrid = { cols, rows, cell, width: scene.width, depth: scene.depth, blocked: new Uint8Array(cols * rows), boothAt: new Int32Array(cols * rows).fill(-1) };
  scene.booths.forEach((booth, i) =>
    forCellsIn(grid, booth, 0, (index) => {
      grid.blocked[index] = 1;
      grid.boothAt[index] = i;
    })
  );
  for (const element of scene.elements) {
    if (BLOCKING.has(element.type)) forCellsIn(grid, element, 0, (index) => (grid.blocked[index] = 1));
  }
  return grid;
}

/** The walkable cell nearest to a point (searching outwards ring by ring), or -1 when there is none nearby. */
export function nearestWalkable(grid: WalkGrid, x: number, z: number, maxRings = 40): number {
  const [c0, r0] = cellOf(grid, x, z);
  for (let ring = 0; ring <= maxRings; ring++) {
    let best = -1;
    let bestD = Infinity;
    for (let r = r0 - ring; r <= r0 + ring; r++) {
      for (let c = c0 - ring; c <= c0 + ring; c++) {
        if (Math.max(Math.abs(r - r0), Math.abs(c - c0)) !== ring) continue;
        if (r < 0 || c < 0 || r >= grid.rows || c >= grid.cols) continue;
        const index = r * grid.cols + c;
        if (grid.blocked[index]) continue;
        const [cx, cz] = centreOf(grid, c, r);
        const d = Math.hypot(cx - x, cz - z);
        if (d < bestD) {
          bestD = d;
          best = index;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/**
 * Binary min-heap of cell indices keyed by distance, in typed arrays that grow as needed (a big hall pushes hundreds
 * of thousands of entries per walk, so plain arrays and tuple swaps were most of the cost).
 */
class Heap {
  private items = new Int32Array(1024);
  private keys = new Float64Array(1024);
  size = 0;
  /** The key of the entry `pop` returned last. */
  lastKey = 0;
  push(item: number, key: number) {
    if (this.size === this.items.length) {
      const items = new Int32Array(this.size * 2);
      const keys = new Float64Array(this.size * 2);
      items.set(this.items);
      keys.set(this.keys);
      this.items = items;
      this.keys = keys;
    }
    const items = this.items;
    const keys = this.keys;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      items[i] = items[p];
      keys[i] = keys[p];
      i = p;
    }
    items[i] = item;
    keys[i] = key;
  }
  pop(): number {
    const items = this.items;
    const keys = this.keys;
    const top = items[0];
    this.lastKey = keys[0];
    const n = --this.size;
    if (n > 0) {
      const item = items[n];
      const key = keys[n];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        let mKey = key;
        if (l < n && keys[l] < mKey) {
          m = l;
          mKey = keys[l];
        }
        if (r < n && keys[r] < mKey) m = r;
        if (m === i) break;
        items[i] = items[m];
        keys[i] = keys[m];
        i = m;
      }
      items[i] = item;
      keys[i] = key;
    }
    return top;
  }
}

export interface DistanceField {
  /** Walking metres from the nearest source; Infinity where unreachable. */
  dist: Float32Array;
  /** The previous cell on the shortest walk back to a source, else -1. */
  prev: Int32Array;
}

const STEPS: Array<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

const STEP_DC = Int8Array.from(STEPS, ([dc]) => dc);
const STEP_DR = Int8Array.from(STEPS, ([, dr]) => dr);

/** Shortest walking distance from any of `sources` (cell indices) to every cell. */
export function distanceField(grid: WalkGrid, sources: number[]): DistanceField {
  const n = grid.cols * grid.rows;
  const dist = new Float32Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new Heap();
  for (const s of sources) {
    if (s < 0 || grid.blocked[s]) continue;
    dist[s] = 0;
    heap.push(s, 0);
  }
  const { cols, rows, blocked } = grid;
  const straight = grid.cell;
  const diagonal = Math.SQRT2 * grid.cell;
  while (heap.size) {
    const current = heap.pop();
    const base = dist[current];
    // A cell pushed again with a shorter walk leaves its older, longer entry behind: nothing to do for that one.
    if (Math.fround(heap.lastKey) > base) continue;
    const c = current % cols;
    const r = (current - c) / cols;
    // Same order as STEPS: right, left, down, up, then the four diagonals.
    for (let k = 0; k < 8; k++) {
      const dc = STEP_DC[k];
      const dr = STEP_DR[k];
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const next = nr * cols + nc;
      if (blocked[next]) continue;
      // No squeezing diagonally between two blocked cells.
      if (k >= 4 && (blocked[r * cols + nc] || blocked[nr * cols + c])) continue;
      const d = base + (k >= 4 ? diagonal : straight);
      if (d < dist[next]) {
        dist[next] = d;
        prev[next] = current;
        heap.push(next, d);
      }
    }
  }
  return { dist, prev };
}

/** Cells from `target` back to the field's source, nearest the target first. Empty when unreachable. */
export function walkBack(field: DistanceField, target: number): number[] {
  if (target < 0 || !Number.isFinite(field.dist[target])) return [];
  const path: number[] = [];
  for (let at = target; at !== -1; at = field.prev[at]) {
    path.push(at);
    if (path.length > field.prev.length) break;
  }
  return path;
}

/** True when a straight line between two cells crosses only walkable cells (sampled every quarter cell). */
export function clearLine(grid: WalkGrid, a: number, b: number): boolean {
  const ac = a % grid.cols;
  const ar = (a - ac) / grid.cols;
  const bc = b % grid.cols;
  const br = (b - bc) / grid.cols;
  const steps = Math.max(1, Math.ceil(Math.hypot(bc - ac, br - ar) * 4));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const c = Math.round(ac + (bc - ac) * t);
    const r = Math.round(ar + (br - ar) * t);
    if (grid.blocked[r * grid.cols + c]) return false;
  }
  return true;
}

/** A walk as hall points: the grid's staircase is straightened wherever there is a clear line of sight. */
export function pathPoints(grid: WalkGrid, cells: number[]): Array<{ x: number; z: number }> {
  if (cells.length === 0) return [];
  const kept = [cells[0]];
  let anchor = 0;
  for (let i = 2; i < cells.length; i++) {
    if (!clearLine(grid, cells[anchor], cells[i])) {
      kept.push(cells[i - 1]);
      anchor = i - 1;
    }
  }
  if (cells.length > 1) kept.push(cells[cells.length - 1]);
  return kept.map((index) => {
    const [x, z] = centreOf(grid, index % grid.cols, Math.floor(index / grid.cols));
    return { x, z };
  });
}

/** Whether a walker of `radius` metres can stand at a hall point: inside the hall, clear of every blocked cell. */
export function canStand(grid: WalkGrid, x: number, z: number, radius = 0.25): boolean {
  for (const [dx, dz] of [[0, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius]]) {
    const [c, r] = cellOf(grid, x + dx, z + dz);
    if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows || grid.blocked[r * grid.cols + c]) return false;
  }
  return true;
}

/**
 * One step of a walker from (x, z) by (dx, dz). Blocked straight ahead, it slides along the wall (keeps the free
 * part of the step) instead of stopping dead. A walker already closer to a wall than `radius` (a planned path may end
 * there) can still walk on along or away from it.
 */
export function moveWithin(grid: WalkGrid, x: number, z: number, dx: number, dz: number, radius = 0.25): { x: number; z: number } {
  if (radius > 0 && !canStand(grid, x, z, radius)) return moveWithin(grid, x, z, dx, dz, 0);
  if (canStand(grid, x + dx, z + dz, radius)) return { x: x + dx, z: z + dz };
  if (dx && canStand(grid, x + dx, z, radius)) return { x: x + dx, z };
  if (dz && canStand(grid, x, z + dz, radius)) return { x, z: z + dz };
  return { x, z };
}
