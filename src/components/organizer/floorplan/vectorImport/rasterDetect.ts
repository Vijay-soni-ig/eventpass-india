import type { Point, ShapeEntity } from "./types";

export interface RasterImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel (the layout of canvas ImageData). */
  data: Uint8ClampedArray;
}

export interface DetectOptions {
  /** Smallest stall side as a fraction of the image's longer side. Default 0.6%. */
  minSideFraction?: number;
  /** Minimum share of a region's bounding rectangle that must be filled. Default 0.85. */
  minFill?: number;
}

/** Otsu's method: the gray level that best separates ink from paper. */
export function otsuThreshold(gray: Uint8Array): number {
  const histogram = new Array<number>(256).fill(0);
  for (let i = 0; i < gray.length; i += 1) histogram[gray[i]] += 1;
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t += 1) sum += t * histogram[t];
  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let bestVariance = -1;
  for (let t = 0; t < 256; t += 1) {
    weightBackground += histogram[t];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += t * histogram[t];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const variance = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = t;
    }
  }
  return best;
}

/**
 * Finds stall-shaped regions in a line-art floor plan image: stalls are the enclosed paper-coloured
 * areas bounded by outlines. Works on clean plans (dark lines on a light background, or the reverse);
 * photographs, shaded or decorative plans and outlines with large gaps will find little or nothing,
 * which is why the result always goes through the review screen.
 *
 * Returns four-corner outlines in image pixels (Y down), ready for the same pipeline as vector files.
 */
export function detectStallShapes(image: RasterImage, options: DetectOptions = {}): ShapeEntity[] {
  const { width, height, data } = image;
  const total = width * height;
  if (width < 8 || height < 8 || data.length < total * 4) return [];
  const minSide = Math.max(4, Math.max(width, height) * (options.minSideFraction ?? 0.006));
  const minFill = options.minFill ?? 0.85;

  // 1. Gray, with transparent pixels counted as paper.
  const gray = new Uint8Array(total);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    const alpha = data[p + 3];
    gray[i] = alpha < 128 ? 255 : Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
  }

  // 2. Ink mask. If most of the image is dark the drawing is light-on-dark, so flip it.
  const threshold = otsuThreshold(gray);
  let dark = 0;
  for (let i = 0; i < total; i += 1) if (gray[i] <= threshold) dark += 1;
  const invert = dark > total * 0.5;
  const ink = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) ink[i] = (gray[i] <= threshold) !== invert ? 1 : 0;

  // 3. Thicken ink by one pixel so hairline gaps in an outline do not leak one stall into its neighbour.
  const sealed = new Uint8Array(ink);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (ink[i] === 0 && (ink[i - 1] || ink[i + 1] || ink[i - width] || ink[i + width])) sealed[i] = 1;
    }
  }

  // 4. Connected regions of paper (4-connected), with their extents and second moments.
  const labels = new Int32Array(total); // 0 = unlabelled or ink
  const stack = new Int32Array(total);
  interface Region {
    area: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    sumX: number;
    sumY: number;
    sumXX: number;
    sumYY: number;
    sumXY: number;
    border: boolean;
  }
  const regions: Region[] = [{ area: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, sumX: 0, sumY: 0, sumXX: 0, sumYY: 0, sumXY: 0, border: true }];
  for (let start = 0; start < total; start += 1) {
    if (sealed[start] === 1 || labels[start] !== 0) continue;
    const id = regions.length;
    const r: Region = { area: 0, minX: width, maxX: 0, minY: height, maxY: 0, sumX: 0, sumY: 0, sumXX: 0, sumYY: 0, sumXY: 0, border: false };
    let top = 0;
    stack[top++] = start;
    labels[start] = id;
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      const y = (i - x) / width;
      r.area += 1;
      if (x < r.minX) r.minX = x;
      if (x > r.maxX) r.maxX = x;
      if (y < r.minY) r.minY = y;
      if (y > r.maxY) r.maxY = y;
      r.sumX += x;
      r.sumY += y;
      r.sumXX += x * x;
      r.sumYY += y * y;
      r.sumXY += x * y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) r.border = true;
      if (x > 0 && sealed[i - 1] === 0 && labels[i - 1] === 0) { labels[i - 1] = id; stack[top++] = i - 1; }
      if (x < width - 1 && sealed[i + 1] === 0 && labels[i + 1] === 0) { labels[i + 1] = id; stack[top++] = i + 1; }
      if (y > 0 && sealed[i - width] === 0 && labels[i - width] === 0) { labels[i - width] = id; stack[top++] = i - width; }
      if (y < height - 1 && sealed[i + width] === 0 && labels[i + width] === 0) { labels[i + width] = id; stack[top++] = i + width; }
    }
    regions.push(r);
  }

  // 5. Keep regions that are enclosed, stall-sized and not huge; remember each one's principal axis.
  const maxArea = total * 0.25;
  interface Keep {
    id: number;
    cx: number;
    cy: number;
    angle: number;
    minU: number;
    maxU: number;
    minV: number;
    maxV: number;
  }
  const kept = new Map<number, Keep>();
  regions.forEach((r, id) => {
    if (id === 0 || r.border || r.area > maxArea) return;
    const w = r.maxX - r.minX + 1;
    const h = r.maxY - r.minY + 1;
    if (Math.min(w, h) < minSide || r.area < minSide * minSide * 0.5) return;
    const cx = r.sumX / r.area;
    const cy = r.sumY / r.area;
    const mu20 = r.sumXX / r.area - cx * cx;
    const mu02 = r.sumYY / r.area - cy * cy;
    const mu11 = r.sumXY / r.area - cx * cy;
    kept.set(id, { id, cx, cy, angle: 0.5 * Math.atan2(2 * mu11, mu20 - mu02), minU: Infinity, maxU: -Infinity, minV: Infinity, maxV: -Infinity });
  });
  if (kept.size === 0) return [];

  // 6. Second pass: extents of each kept region along its own principal axes.
  for (let i = 0; i < total; i += 1) {
    const k = kept.get(labels[i]);
    if (!k) continue;
    const x = i % width;
    const y = (i - x) / width;
    const cos = Math.cos(k.angle);
    const sin = Math.sin(k.angle);
    const u = (x - k.cx) * cos + (y - k.cy) * sin;
    const v = -(x - k.cx) * sin + (y - k.cy) * cos;
    if (u < k.minU) k.minU = u;
    if (u > k.maxU) k.maxU = u;
    if (v < k.minV) k.minV = v;
    if (v > k.maxV) k.maxV = v;
  }

  // 7. Rectangular enough? Prefer the upright box unless a rotated one fits clearly better.
  const shapes: ShapeEntity[] = [];
  for (const k of kept.values()) {
    const r = regions[k.id];
    const upright = (r.maxX - r.minX + 1) * (r.maxY - r.minY + 1);
    const rotatedW = k.maxU - k.minU + 1;
    const rotatedH = k.maxV - k.minV + 1;
    const rotated = rotatedW * rotatedH;
    const fillUpright = r.area / upright;
    const fillRotated = r.area / rotated;
    let corners: Point[];
    let fill: number;
    if (fillRotated > fillUpright + 0.05) {
      fill = fillRotated;
      const cos = Math.cos(k.angle);
      const sin = Math.sin(k.angle);
      const at = (u: number, v: number): Point => [k.cx + u * cos - v * sin, k.cy + u * sin + v * cos];
      corners = [at(k.minU - 0.5, k.minV - 0.5), at(k.maxU + 0.5, k.minV - 0.5), at(k.maxU + 0.5, k.maxV + 0.5), at(k.minU - 0.5, k.maxV + 0.5)];
    } else {
      fill = fillUpright;
      corners = [
        [r.minX, r.minY],
        [r.maxX + 1, r.minY],
        [r.maxX + 1, r.maxY + 1],
        [r.minX, r.maxY + 1],
      ];
    }
    if (fill >= minFill) shapes.push({ kind: "shape", points: corners, layer: "(image)" });
  }
  return shapes;
}
