import { VectorImportError, type Entity, type Point, type RectCandidate, type ShapeEntity, type TextEntity } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** More stall-like shapes than any real hall has: the drawing is not a stall layer. */
export const MAX_CANDIDATES = 5000;

const finitePoint = (p: Point) => Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Min and max of a list without spreading it into function arguments (which overflows the stack on big lists). */
function extent(values: number[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

/** A coarse grid of boxes, so "what is near this point?" does not scan every stall. */
class BoxGrid {
  private cells = new Map<string, number[]>();
  private wide: number[] = [];
  constructor(private cell: number) {}
  private span(lo: number, hi: number): [number, number] {
    return [Math.floor(lo / this.cell), Math.floor(hi / this.cell)];
  }
  add(id: number, minX: number, minY: number, maxX: number, maxY: number) {
    const [x0, x1] = this.span(minX, maxX);
    const [y0, y1] = this.span(minY, maxY);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) {
      this.wide.push(id); // a huge box would fill thousands of cells; it is checked against every query instead
      return;
    }
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const key = `${x},${y}`;
        const list = this.cells.get(key);
        if (list) list.push(id);
        else this.cells.set(key, [id]);
      }
    }
  }
  /** Ids whose box touches the cells overlapping the query box (candidates: test them exactly). */
  query(minX: number, minY: number, maxX: number, maxY: number): number[] {
    const [x0, x1] = this.span(minX, maxX);
    const [y0, y1] = this.span(minY, maxY);
    const out = new Set<number>(this.wide);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4000) {
      for (const list of this.cells.values()) for (const id of list) out.add(id);
      return Array.from(out);
    }
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) for (const id of this.cells.get(`${x},${y}`) ?? []) out.add(id);
    }
    return Array.from(out);
  }
}

function normalizeRotation(width: number, height: number, degrees: number) {
  let r = degrees % 180;
  if (r > 90) r -= 180;
  if (r <= -90) r += 180;
  // A quarter turn is the same box with width and height swapped.
  if (Math.abs(Math.abs(r) - 90) < 0.01) return { width: height, height: width, rotation: 0 };
  return { width, height, rotation: Math.abs(r) < 0.01 ? 0 : r };
}

/**
 * Reduces an outline to a rotated rectangle. A clean 4-point rectangle (any angle) is exact;
 * anything else falls back to its axis-aligned bounding box, marked inexact.
 */
export function rectFromPoints(points: Point[], id: string, layer: string): RectCandidate | null {
  // One bad coordinate (Infinity/NaN from a corrupt file) must drop that shape, not poison every later calculation.
  if (!points.every(finitePoint)) return null;
  const pts = points.length > 3 && points[0][0] === points[points.length - 1][0] && points[0][1] === points[points.length - 1][1] ? points.slice(0, -1) : points;
  if (pts.length < 3) return null;
  if (pts.length === 4) {
    const e = (a: Point, b: Point): Point => [b[0] - a[0], b[1] - a[1]];
    const e0 = e(pts[0], pts[1]);
    const e1 = e(pts[1], pts[2]);
    const e2 = e(pts[2], pts[3]);
    const e3 = e(pts[3], pts[0]);
    const l0 = Math.hypot(...e0);
    const l1 = Math.hypot(...e1);
    const tol = Math.max(l0, l1) * 0.01;
    const opposite = Math.hypot(e0[0] + e2[0], e0[1] + e2[1]) <= tol && Math.hypot(e1[0] + e3[0], e1[1] + e3[1]) <= tol;
    const right = l0 > 0 && l1 > 0 && Math.abs(e0[0] * e1[0] + e0[1] * e1[1]) / (l0 * l1) < 0.02;
    if (opposite && right) {
      const angle = (Math.atan2(e0[1], e0[0]) * 180) / Math.PI;
      const n = normalizeRotation(l0, l1, angle);
      const cx = (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4;
      const cy = (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) / 4;
      return { id, layer, cx, cy, width: n.width, height: n.height, rotation: n.rotation, exact: true };
    }
  }
  const [minX, maxX] = extent(pts.map((p) => p[0]));
  const [minY, maxY] = extent(pts.map((p) => p[1]));
  if (maxX - minX <= 0 || maxY - minY <= 0) return null;
  return { id, layer, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, width: maxX - minX, height: maxY - minY, rotation: 0, exact: false };
}

/** True when the point lies inside the (rotated) rectangle. */
export function containsPoint(rect: RectCandidate, x: number, y: number): boolean {
  const a = (-rect.rotation * Math.PI) / 180;
  const dx = x - rect.cx;
  const dy = y - rect.cy;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(lx) <= rect.width / 2 && Math.abs(ly) <= rect.height / 2;
}

/** Corners of the rotated rectangle. */
export function cornersOf(rect: RectCandidate): Point[] {
  const a = (rect.rotation * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Point[]).map(([sx, sy]) => {
    const x = (sx * rect.width) / 2;
    const y = (sy * rect.height) / 2;
    return [rect.cx + x * cos - y * sin, rect.cy + x * sin + y * cos] as Point;
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
}

/**
 * Turns the file's shapes into stall-sized rectangle candidates. Drops specks (below
 * 0.3% of the drawing's longest side) and "frames": a shape that contains the centres of
 * three or more other shapes is the hall outline or a zone box, not a stall.
 */
export function buildCandidates(entities: Entity[]): RectCandidate[] {
  const all: RectCandidate[] = [];
  // The same outline drawn twice (fill plus stroke, a rect plus a path) must become one stall, not two.
  const drawn = new Set<string>();
  entities.forEach((entity, index) => {
    if (entity.kind !== "shape") return;
    const rect = rectFromPoints((entity as ShapeEntity).points, `c${index}`, entity.layer);
    if (!rect) return;
    const key = [rect.layer, rect.cx, rect.cy, rect.width, rect.height, rect.rotation].map((n) => (typeof n === "number" ? Math.round(n * 100) / 100 : n)).join("|");
    if (drawn.has(key)) return;
    drawn.add(key);
    all.push(rect);
  });
  if (all.length === 0) return [];
  const [minX, maxX] = extent(all.flatMap((r) => cornersOf(r).map((p) => p[0])));
  const [minY, maxY] = extent(all.flatMap((r) => cornersOf(r).map((p) => p[1])));
  const minSide = Math.max(maxX - minX, maxY - minY) * 0.003;
  const sized = all.filter((r) => Math.min(r.width, r.height) >= minSide);

  // Frames (hall outline, zone boxes): a shape containing the centres of three or more others.
  const centres = new BoxGrid(Math.max(1e-9, median(sized.map((r) => Math.max(r.width, r.height)))));
  sized.forEach((r, i) => centres.add(i, r.cx, r.cy, r.cx, r.cy));
  const kept = sized.filter((r, index) => {
    const [bx0, bx1] = extent(cornersOf(r).map((p) => p[0]));
    const [by0, by1] = extent(cornersOf(r).map((p) => p[1]));
    let inside = 0;
    for (const i of centres.query(bx0, by0, bx1, by1)) {
      if (i !== index && containsPoint(r, sized[i].cx, sized[i].cy) && ++inside >= 3) return false;
    }
    return true;
  });
  if (kept.length > MAX_CANDIDATES) {
    throw new VectorImportError(`This drawing has ${kept.length} stall-like shapes, more than a hall can have (max ${MAX_CANDIDATES}). Export only the stall layer and try again.`);
  }
  return kept;
}

export interface LayerSummary {
  layer: string;
  count: number;
}

/** Layers by number of candidates, most first. The first is the best guess for "the stall layer". */
export function summarizeLayers(candidates: RectCandidate[]): LayerSummary[] {
  const counts = new Map<string, number>();
  for (const c of candidates) counts.set(c.layer, (counts.get(c.layer) ?? 0) + 1);
  return Array.from(counts, ([layer, count]) => ({ layer, count })).sort((a, b) => b.count - a.count || a.layer.localeCompare(b.layer));
}

/**
 * Matches text to stalls: a label inside a stall wins (smallest such stall); otherwise the
 * nearest stall centre within one stall length. Each stall takes at most one label.
 */
export function assignLabels(candidates: RectCandidate[], entities: Entity[]): Map<string, string> {
  const labels = new Map<string, string>();
  const texts = entities.filter((e): e is TextEntity => e.kind === "text" && e.text.length <= 40 && Number.isFinite(e.x) && Number.isFinite(e.y));
  if (candidates.length === 0) return labels;
  // Each stall is indexed over its box grown by its own length, so one point lookup finds every stall
  // the text could belong to, whether inside it or merely next to it.
  const grid = new BoxGrid(Math.max(1e-9, median(candidates.map((c) => Math.max(c.width, c.height)))));
  candidates.forEach((c, i) => {
    const corners = cornersOf(c);
    const [x0, x1] = extent(corners.map((p) => p[0]));
    const [y0, y1] = extent(corners.map((p) => p[1]));
    const reach = Math.max(c.width, c.height);
    grid.add(i, x0 - reach, y0 - reach, x1 + reach, y1 + reach);
  });
  for (const text of texts) {
    const near = grid.query(text.x, text.y, text.x, text.y).map((i) => candidates[i]).filter((c) => !labels.has(c.id));
    const inside = near.filter((c) => containsPoint(c, text.x, text.y)).sort((a, b) => a.width * a.height - b.width * b.height)[0];
    if (inside) {
      labels.set(inside.id, text.text);
      continue;
    }
    let best: RectCandidate | null = null;
    let bestDistance = Infinity;
    for (const c of near) {
      const d = Math.hypot(c.cx - text.x, c.cy - text.y);
      if (d <= Math.max(c.width, c.height) && d < bestDistance) {
        best = c;
        bestDistance = d;
      }
    }
    if (best) labels.set(best.id, text.text);
  }
  return labels;
}

export interface FittedStall {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/**
 * Scales the chosen stalls uniformly into the plan canvas (keeping proportions) with a margin
 * on every side. Bounds use both the rotated footprint and the unrotated box, because the
 * server checks the unrotated box and publish checks the rotated footprint.
 */
export function fitToCanvas(candidates: RectCandidate[], canvasWidth: number, canvasHeight: number, margin = 20): { scale: number; stalls: FittedStall[] } {
  if (candidates.length === 0) return { scale: 1, stalls: [] };
  const points: Point[] = candidates.flatMap((c) => [
    ...cornersOf(c),
    [c.cx - c.width / 2, c.cy - c.height / 2] as Point,
    [c.cx + c.width / 2, c.cy + c.height / 2] as Point,
  ]);
  const [minX, maxX] = extent(points.map((p) => p[0]));
  const [minY, maxY] = extent(points.map((p) => p[1]));
  const availW = Math.max(1, canvasWidth - 2 * margin);
  const availH = Math.max(1, canvasHeight - 2 * margin);
  const scale = Math.min(availW / Math.max(maxX - minX, 1e-9), availH / Math.max(maxY - minY, 1e-9));
  const offsetX = margin + (availW - (maxX - minX) * scale) / 2;
  const offsetY = margin + (availH - (maxY - minY) * scale) / 2;
  const stalls = candidates.map((c) => {
    const width = c.width * scale;
    const height = c.height * scale;
    const cx = (c.cx - minX) * scale + offsetX;
    const cy = (c.cy - minY) * scale + offsetY;
    return { id: c.id, x: round2(cx - width / 2), y: round2(cy - height / 2), width: round2(width), height: round2(height), rotation: round2(c.rotation) };
  });
  return { scale, stalls };
}

/**
 * Places stalls exactly as they sit inside a source image of `frameWidth` x `frameHeight` pixels,
 * scaled to fit the plan canvas the way the editor shows a background image (contained and centred).
 * Used for images so detected stalls land over the stalls in the picture.
 */
export function fitToFrame(candidates: RectCandidate[], frameWidth: number, frameHeight: number, canvasWidth: number, canvasHeight: number): { scale: number; stalls: FittedStall[] } {
  if (candidates.length === 0 || frameWidth <= 0 || frameHeight <= 0) return { scale: 1, stalls: [] };
  const scale = Math.min(canvasWidth / frameWidth, canvasHeight / frameHeight);
  const offsetX = (canvasWidth - frameWidth * scale) / 2;
  const offsetY = (canvasHeight - frameHeight * scale) / 2;
  const stalls = candidates.map((c) => {
    const width = Math.min(c.width * scale, canvasWidth);
    const height = Math.min(c.height * scale, canvasHeight);
    const cx = c.cx * scale + offsetX;
    const cy = c.cy * scale + offsetY;
    const x = Math.min(Math.max(0, cx - width / 2), canvasWidth - width);
    const y = Math.min(Math.max(0, cy - height / 2), canvasHeight - height);
    return { id: c.id, x: round2(x), y: round2(y), width: round2(width), height: round2(height), rotation: round2(c.rotation) };
  });
  return { scale, stalls };
}

const formatMetres = (value: number) => {
  const half = Math.round(value * 2) / 2; // nearest half metre, which is how stalls are sold
  return Number.isInteger(half) ? String(half) : half.toFixed(1);
};

/**
 * The shorter side of a typical stall in metres, from a file that states its own units (metres per drawing unit).
 * Null when the file does not say, or the answer is not a believable stall (under 0.5 m or over 30 m: a wrong unit).
 */
export function typicalSideMetres(candidates: RectCandidate[], metresPerUnit: number | undefined): number | null {
  if (!metresPerUnit || !(metresPerUnit > 0) || candidates.length === 0) return null;
  const metres = median(candidates.map((c) => Math.min(c.width, c.height))) * metresPerUnit;
  return metres >= 0.5 && metres <= 30 ? Math.round(metres * 100) / 100 : null;
}

/**
 * Real-world size labels ("3 x 2.5 m") for stalls whose drawing units are unknown. The organizer says
 * how long the shorter side of a typical stall really is; every stall is then scaled from the drawing's
 * median shorter side. Returns an empty map when the input is unusable.
 */
export function sizeLabels(candidates: RectCandidate[], typicalShorterSideMetres: number): Map<string, string> {
  if (!(typicalShorterSideMetres > 0) || !Number.isFinite(typicalShorterSideMetres) || candidates.length === 0) return new Map();
  const typical = median(candidates.map((c) => Math.min(c.width, c.height)));
  if (!(typical > 0)) return new Map();
  return sizeLabelsFromScale(candidates, typicalShorterSideMetres / typical);
}

/**
 * The plan's own scale (metres per canvas unit) after an import, from the file's units and how much the drawing was
 * shrunk or enlarged to fit. Undefined when the answer cannot be stored (the plan keeps six decimals, up to 1000).
 */
export function planScaleFromImport(metresPerUnit: number | undefined, placedScale: number): number | undefined {
  if (!metresPerUnit || !(placedScale > 0)) return undefined;
  const scale = Math.round((metresPerUnit / placedScale) * 1e6) / 1e6;
  return scale >= 0.0001 && scale <= 1000 ? scale : undefined;
}

/** What the organizer typed as the stall size: a bare number is a typical stall's shorter side in metres, anything else one label for every stall. */
export type TypedStallSize = { kind: "side"; metres: number } | { kind: "label"; label: string };

export function parseStallSize(text: string): TypedStallSize | null {
  const value = text.trim();
  if (!value) return null;
  const side = /^(\d+(?:\.\d+)?|\.\d+)\s*m?$/i.exec(value);
  return side ? { kind: "side", metres: Number(side[1]) } : { kind: "label", label: value };
}

/** Size labels from a known scale (metres per drawing unit), for files that state their own units. */
export function sizeLabelsFromScale(candidates: RectCandidate[], metresPerUnit: number): Map<string, string> {
  const labels = new Map<string, string>();
  if (!(metresPerUnit > 0) || !Number.isFinite(metresPerUnit)) return labels;
  for (const c of candidates) {
    const a = c.width * metresPerUnit;
    const b = c.height * metresPerUnit;
    labels.set(c.id, `${formatMetres(Math.min(a, b))} x ${formatMetres(Math.max(a, b))} m`);
  }
  return labels;
}

export interface PlacedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The boxes that sit on top of (overlap by more than a sliver) any of the existing boxes. Rotation is ignored: a rough check. */
export function overlappingBoxes<T extends PlacedBox>(boxes: T[], existing: PlacedBox[]): T[] {
  if (existing.length === 0) return [];
  return boxes.filter((b) =>
    existing.some((e) => {
      const ix = Math.min(b.x + b.width, e.x + e.width) - Math.max(b.x, e.x);
      const iy = Math.min(b.y + b.height, e.y + e.height) - Math.max(b.y, e.y);
      return ix > 0 && iy > 0 && ix * iy > 0.1 * Math.min(b.width * b.height, e.width * e.height);
    })
  );
}

export const countOverlapping = (boxes: PlacedBox[], existing: PlacedBox[]): number => overlappingBoxes(boxes, existing).length;
