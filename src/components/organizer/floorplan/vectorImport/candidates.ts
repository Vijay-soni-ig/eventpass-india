import type { Entity, Point, RectCandidate, ShapeEntity, TextEntity } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;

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
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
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
  entities.forEach((entity, index) => {
    if (entity.kind !== "shape") return;
    const rect = rectFromPoints((entity as ShapeEntity).points, `c${index}`, entity.layer);
    if (rect) all.push(rect);
  });
  if (all.length === 0) return [];
  const xs = all.flatMap((r) => cornersOf(r).map((p) => p[0]));
  const ys = all.flatMap((r) => cornersOf(r).map((p) => p[1]));
  const longest = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const minSide = longest * 0.003;
  const sized = all.filter((r) => Math.min(r.width, r.height) >= minSide);
  return sized.filter((r) => {
    let inside = 0;
    for (const other of sized) {
      if (other !== r && containsPoint(r, other.cx, other.cy) && ++inside >= 3) return false;
    }
    return true;
  });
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
  const texts = entities.filter((e): e is TextEntity => e.kind === "text" && e.text.length <= 40);
  for (const text of texts) {
    const inside = candidates
      .filter((c) => !labels.has(c.id) && containsPoint(c, text.x, text.y))
      .sort((a, b) => a.width * a.height - b.width * b.height)[0];
    if (inside) {
      labels.set(inside.id, text.text);
      continue;
    }
    let best: RectCandidate | null = null;
    let bestDistance = Infinity;
    for (const c of candidates) {
      if (labels.has(c.id)) continue;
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
  const minX = Math.min(...points.map((p) => p[0]));
  const maxX = Math.max(...points.map((p) => p[0]));
  const minY = Math.min(...points.map((p) => p[1]));
  const maxY = Math.max(...points.map((p) => p[1]));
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
