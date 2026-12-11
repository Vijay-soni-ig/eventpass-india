import type { PlacedBox } from "./candidates";

/** A move-and-shrink applied to everything imported: new = old * scale + (dx, dy). */
export interface Placement {
  scale: number;
  dx: number;
  dy: number;
}

/** Cells per side of the occupancy grid the free area is searched on. */
const GRID = 120;
/** Stalls are not shrunk below this share of their size: past that they are too small to work with. */
export const MIN_FIT_SCALE = 0.15;

/**
 * Finds where a group of the given size (its bounding box, in canvas units) fits best among the stalls already on the
 * plan: the free rectangle that lets it keep the largest share of its size. Returns null when no free area leaves it
 * at least MIN_FIT_SCALE. The search is on a coarse grid, with a margin of a cell around existing stalls, so it is
 * a quick approximation, not exact packing.
 */
export function fitIntoFreeSpace(
  canvasWidth: number,
  canvasHeight: number,
  existing: PlacedBox[],
  group: { x: number; y: number; width: number; height: number },
): Placement | null {
  if (!(canvasWidth > 0) || !(canvasHeight > 0) || !(group.width > 0) || !(group.height > 0)) return null;
  const cw = canvasWidth / GRID;
  const ch = canvasHeight / GRID;
  const occupied = new Uint8Array(GRID * GRID);
  for (const b of existing) {
    const x0 = Math.max(0, Math.floor(b.x / cw) - 1);
    const x1 = Math.min(GRID - 1, Math.floor((b.x + b.width) / cw) + 1);
    const y0 = Math.max(0, Math.floor(b.y / ch) - 1);
    const y1 = Math.min(GRID - 1, Math.floor((b.y + b.height) / ch) + 1);
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) occupied[y * GRID + x] = 1;
  }

  // Largest free rectangles by the histogram method: for each row, the free run of cells above it is a bar chart,
  // and every maximal rectangle ending on that row is the widest span at some bar's height.
  const heights = new Array<number>(GRID).fill(0);
  let best: { scale: number; x: number; y: number; width: number; height: number } | null = null;
  for (let row = 0; row < GRID; row += 1) {
    for (let col = 0; col < GRID; col += 1) heights[col] = occupied[row * GRID + col] ? 0 : heights[col] + 1;
    const stack: number[] = [];
    for (let col = 0; col <= GRID; col += 1) {
      const h = col === GRID ? 0 : heights[col];
      while (stack.length > 0 && heights[stack[stack.length - 1]] >= h) {
        const barHeight = heights[stack.pop() as number];
        const left = stack.length === 0 ? 0 : stack[stack.length - 1] + 1;
        const widthCells = col - left;
        if (barHeight === 0 || widthCells === 0) continue;
        const rect = { x: left * cw, y: (row - barHeight + 1) * ch, width: widthCells * cw, height: barHeight * ch };
        const scale = Math.min(1, rect.width / group.width, rect.height / group.height);
        if (!best || scale > best.scale + 1e-9) best = { scale, ...rect };
      }
      stack.push(col);
    }
  }
  if (!best || best.scale < MIN_FIT_SCALE) return null;
  const { scale } = best;
  return {
    scale,
    dx: best.x + (best.width - group.width * scale) / 2 - group.x * scale,
    dy: best.y + (best.height - group.height * scale) / 2 - group.y * scale,
  };
}

/** Moves and shrinks a box by a placement. Rotation is unchanged. */
export function placeBox<T extends PlacedBox>(box: T, placement: Placement): T {
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    ...box,
    x: round(box.x * placement.scale + placement.dx),
    y: round(box.y * placement.scale + placement.dy),
    width: round(box.width * placement.scale),
    height: round(box.height * placement.scale),
  };
}

/** The box around all the boxes (rotation ignored). */
export function boundsOf(boxes: PlacedBox[]): { x: number; y: number; width: number; height: number } | null {
  if (boxes.length === 0) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.width));
  const y1 = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
