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
  /** Longest side divided by shortest side. Thin strips (walls, hatch lines between stripes) are not stalls. Default 12. */
  maxAspect?: number;
}

const DEFAULT_MAX_ASPECT = 12;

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

/** Stalls drawn as outlines: enclosed paper-coloured regions bounded by ink (or light lines on a dark ground). */
function detectOutlinedStalls(image: RasterImage, options: DetectOptions = {}, counters?: Array<{ minX: number; minY: number; maxX: number; maxY: number }>): ShapeEntity[] {
  const { width, height, data } = image;
  const total = width * height;
  if (width < 8 || height < 8 || data.length < total * 4) return [];
  const minSide = Math.max(4, Math.max(width, height) * (options.minSideFraction ?? 0.006));
  const minFill = options.minFill ?? 0.85;
  const maxAspect = options.maxAspect ?? DEFAULT_MAX_ASPECT;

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
    let shortSide: number;
    let longSide: number;
    if (fillRotated > fillUpright + 0.05) {
      fill = fillRotated;
      shortSide = Math.min(rotatedW, rotatedH);
      longSide = Math.max(rotatedW, rotatedH);
      const cos = Math.cos(k.angle);
      const sin = Math.sin(k.angle);
      const at = (u: number, v: number): Point => [k.cx + u * cos - v * sin, k.cy + u * sin + v * cos];
      corners = [at(k.minU - 0.5, k.minV - 0.5), at(k.maxU + 0.5, k.minV - 0.5), at(k.maxU + 0.5, k.maxV + 0.5), at(k.minU - 0.5, k.maxV + 0.5)];
    } else {
      fill = fillUpright;
      shortSide = Math.min(r.maxX - r.minX + 1, r.maxY - r.minY + 1);
      longSide = Math.max(r.maxX - r.minX + 1, r.maxY - r.minY + 1);
      corners = [
        [r.minX, r.minY],
        [r.maxX + 1, r.minY],
        [r.maxX + 1, r.maxY + 1],
        [r.minX, r.maxY + 1],
      ];
    }
    // A diagonal sliver has a big upright box but is only a few pixels thick; walls and hatch gaps are long thin strips.
    if (fill >= minFill && shortSide >= minSide && longSide <= shortSide * maxAspect) {
      if (isLetterCounter(ink, width, height, r, shortSide)) counters?.push({ minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY });
      else shapes.push({ kind: "shape", points: corners, layer: "(image)" });
    }
  }
  return shapes;
}

/** An enclosing line this many times thicker than the region's short side is the stroke of a letter, not a drawn outline. */
const LETTER_STROKE_RATIO = 0.28;

/**
 * The paper inside a letter (the hole of an o, e, a, p, 4...) is enclosed by ink like a stall is, but the ink around it
 * is the thick stroke of the letter: about a third of the hole's size. A drawn stall outline is a few pixels on a box
 * tens of pixels across. Measures the ink run just outside the middle of each side and compares the typical run with
 * the region's short side.
 */
function isLetterCounter(ink: Uint8Array, width: number, height: number, r: { minX: number; maxX: number; minY: number; maxY: number }, shortSide: number): boolean {
  const run = (x0: number, y0: number, dx: number, dy: number) => {
    let n = 0;
    let x = x0 + dx;
    let y = y0 + dy;
    while (x >= 0 && y >= 0 && x < width && y < height && ink[y * width + x] === 1 && n < 400) {
      n += 1;
      x += dx;
      y += dy;
    }
    return n + 1;
  };
  const midX = Math.round((r.minX + r.maxX) / 2);
  const midY = Math.round((r.minY + r.maxY) / 2);
  // The region is the paper inside, which stops one pixel short of the ink (ink is thickened by one pixel before regions are grown).
  const runs = [run(r.minX - 2, midY, -1, 0), run(r.maxX + 2, midY, 1, 0), run(midX, r.minY - 2, 0, -1), run(midX, r.maxY + 2, 0, 1)].sort((a, b) => a - b);
  return (runs[1] + runs[2]) / 2 >= shortSide * LETTER_STROKE_RATIO;
}

/** How far a pixel's colour may sit from its region's seed colour (sum of channel differences) and still join the region. */
const COLOUR_TOLERANCE = 48;
/** Smallest side of a colour-block stall, as a fraction of the image's longer side (keeps lettering out). */
const COLOUR_MIN_SIDE_FRACTION = 0.008;
/** Colour regions larger or smaller than this many times the typical stall are zones, icons or specks, not stalls. */
const SIZE_OUTLIER_FACTOR = 10;
/** Pixel visits allowed while checking candidates, as a multiple of the image size, so a pathological image cannot stall the page. */
const SCAN_BUDGET_FACTOR = 40;
/** A colour block with a side under this many pixels counts as small: it must then be no longer than SMALL_BLOCK_ASPECT times its width. */
const SMALL_BLOCK_SIDE = 8;
const SMALL_BLOCK_ASPECT = 3;
/** Every channel above this is white for the purpose of telling digits from stalls. */
const NEAR_WHITE = 215;
/** A stall must be at least this share of its own box in the stall colour; the number printed on a small stall can take much of it. */
const MIN_COLOUR_SHARE = 0.3;

/**
 * Finds stalls drawn as solid blocks of colour (grey, blue, teal fills with a number on them) rather than as outlines.
 * Pixels are grouped into regions of similar colour; a region is a stall when it is upright, rectangular once the
 * specks inside it (the stall number) are counted as part of it, and not the background.
 */
function detectFilledStalls(image: RasterImage, minSide: number, maxAspect: number): ShapeEntity[] {
  const { width, height, data } = image;
  const total = width * height;
  const rgb = new Uint8Array(total * 3);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    const transparent = data[p + 3] < 128;
    rgb[i * 3] = transparent ? 255 : data[p];
    rgb[i * 3 + 1] = transparent ? 255 : data[p + 1];
    rgb[i * 3 + 2] = transparent ? 255 : data[p + 2];
  }

  const labels = new Int32Array(total); // 0 = unlabelled
  const stack = new Int32Array(total);
  // Parallel arrays (index = region id) rather than one object per region: text makes tens of thousands of tiny regions.
  const area: number[] = [0];
  const minXs: number[] = [0];
  const maxXs: number[] = [0];
  const minYs: number[] = [0];
  const maxYs: number[] = [0];
  const onBorder: boolean[] = [true];
  const seeds: number[] = [0];

  for (let start = 0; start < total; start += 1) {
    if (labels[start] !== 0) continue;
    const id = area.length;
    const sr = rgb[start * 3];
    const sg = rgb[start * 3 + 1];
    const sb = rgb[start * 3 + 2];
    let count = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    let border = false;
    let top = 0;
    stack[top++] = start;
    labels[start] = id;
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      const y = (i - x) / width;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) border = true;
      for (let n = 0; n < 4; n += 1) {
        let j: number;
        if (n === 0) {
          if (x === 0) continue;
          j = i - 1;
        } else if (n === 1) {
          if (x === width - 1) continue;
          j = i + 1;
        } else if (n === 2) {
          if (y === 0) continue;
          j = i - width;
        } else {
          if (y === height - 1) continue;
          j = i + width;
        }
        if (labels[j] !== 0) continue;
        const d = Math.abs(rgb[j * 3] - sr) + Math.abs(rgb[j * 3 + 1] - sg) + Math.abs(rgb[j * 3 + 2] - sb);
        if (d > COLOUR_TOLERANCE) continue;
        labels[j] = id;
        stack[top++] = j;
      }
    }
    area.push(count);
    minXs.push(minX);
    maxXs.push(maxX);
    minYs.push(minY);
    maxYs.push(maxY);
    onBorder.push(border);
    seeds.push(start);
  }

  const maxArea = total * 0.25;
  let budget = total * SCAN_BUDGET_FACTOR;
  const found: Array<{ minX: number; minY: number; maxX: number; maxY: number }> = [];
  for (let id = 1; id < area.length; id += 1) {
    if (onBorder[id] || area[id] > maxArea) continue;
    const w = maxXs[id] - minXs[id] + 1;
    const h = maxYs[id] - minYs[id] + 1;
    if (Math.min(w, h) < minSide || Math.max(w, h) > Math.min(w, h) * maxAspect) continue;
    // Very small blocks must be squarish: long thin ones at that size are the rows of a printed exhibitor list or legend.
    if (Math.min(w, h) < SMALL_BLOCK_SIDE && Math.max(w, h) > Math.min(w, h) * SMALL_BLOCK_ASPECT) continue;
    // Very small near-white blocks are the digits of a number printed on a coloured stall, not stalls.
    if (Math.min(w, h) < SMALL_BLOCK_SIDE && Math.min(rgb[seeds[id] * 3], rgb[seeds[id] * 3 + 1], rgb[seeds[id] * 3 + 2]) > NEAR_WHITE) continue;
    const box = w * h;
    // Most of the box must be this colour; the rest may only be text or a thin edge.
    if (area[id] < box * MIN_COLOUR_SHARE) continue;
    budget -= box;
    if (budget < 0) break;
    const speck = Math.max(30, box * 0.08);
    let covered = 0;
    for (let y = minYs[id]; y <= maxYs[id]; y += 1) {
      const row = y * width;
      for (let x = minXs[id]; x <= maxXs[id]; x += 1) {
        const l = labels[row + x];
        if (l === id || area[l] <= speck) covered += 1;
      }
    }
    if (covered >= box * 0.9) found.push({ minX: minXs[id], minY: minYs[id], maxX: maxXs[id], maxY: maxYs[id] });
    if (found.length > MAX_COLOUR_REGIONS) return [];
  }

  return found.map((f) => ({
    kind: "shape" as const,
    points: [
      [f.minX, f.minY],
      [f.maxX + 1, f.minY],
      [f.maxX + 1, f.maxY + 1],
      [f.minX, f.maxY + 1],
    ] as Point[],
    layer: "(image)",
  }));
}

/** More colour blocks than any real hall has: the image is not a clean plan. */
const MAX_COLOUR_REGIONS = 5000;

const boxOf = (s: ShapeEntity) => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of s.points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, area: Math.max(0, maxX - minX) * Math.max(0, maxY - minY) };
};

/** An outlined region this many times smaller than the typical stall is the inside of a letter or a symbol, not a stall. */
const TINY_OUTLIER_FACTOR = 8;

/** A small region whose short side is at least this share of the typical stall's side is a narrow stall, not a letter. */
const THIN_STALL_SIDE = 0.15;

/** Drops regions far smaller than the typical stall (counters of letters such as A, 0 or 8 enclose small paper regions). */
function dropTinyOutliers(shapes: ShapeEntity[]): ShapeEntity[] {
  if (shapes.length < 6) return shapes;
  const areas = shapes.map((s) => boxOf(s).area).sort((a, b) => a - b);
  const median = areas[Math.floor(areas.length / 2)];
  // A narrow stall (a counter, a pillar-side booth) is small too, but its short side is still a stall's width, which
  // a letter's counter never reaches.
  const keepSide = Math.sqrt(median) * THIN_STALL_SIDE;
  return shapes.filter((s) => {
    const b = boxOf(s);
    return b.area >= median / TINY_OUTLIER_FACTOR || Math.min(b.maxX - b.minX, b.maxY - b.minY) >= keepSide;
  });
}

/** A shape this many times smaller than the box around it is a symbol or fixture inside that box, not a stall of its own. */
const NESTED_FACTOR = 3;

/**
 * Drops small shapes sitting inside a larger shape that holds only one or two of them: the chair inside a table box,
 * the symbol inside a labelled room. A shape holding three or more others is a hall or zone outline, so what is inside
 * it is kept (the outline itself is removed later as a frame).
 */
export function dropNestedFixtures(shapes: ShapeEntity[]): ShapeEntity[] {
  if (shapes.length < 2) return shapes;
  const boxes = shapes.map(boxOf);
  const children: number[][] = boxes.map(() => []);
  for (let i = 0; i < boxes.length; i += 1) {
    const outer = boxes[i];
    if (outer.area <= 0) continue;
    for (let j = 0; j < boxes.length; j += 1) {
      if (i === j) continue;
      const inner = boxes[j];
      if (inner.area * NESTED_FACTOR > outer.area) continue;
      // Allow a pixel of slack: outlines and anti-aliasing make the inner box touch the outer one.
      if (inner.minX >= outer.minX - 1 && inner.maxX <= outer.maxX + 1 && inner.minY >= outer.minY - 1 && inner.maxY <= outer.maxY + 1) children[i].push(j);
    }
  }
  const drop = new Set<number>();
  children.forEach((inside) => {
    if (inside.length >= 1 && inside.length <= 2) inside.forEach((j) => drop.add(j));
  });
  return drop.size === 0 ? shapes : shapes.filter((_, index) => !drop.has(index));
}

/**
 * Finds stall-shaped regions in a floor plan image. Two kinds of plan are handled: outlined stalls (enclosed paper-coloured
 * areas bounded by lines, dark lines on a light background or the reverse) and stalls drawn as solid colour blocks.
 * Photographs, hatched or shaded stalls, dashed outlines and plans with large gaps in the outlines will find little or
 * nothing, which is why the result always goes through the review screen.
 *
 * Returns four-corner outlines in image pixels (Y down), ready for the same pipeline as vector files.
 */
export function detectStallShapes(image: RasterImage, options: DetectOptions = {}): ShapeEntity[] {
  const { width, height, data } = image;
  if (width < 8 || height < 8 || data.length < width * height * 4) return [];
  const minSide = Math.max(4, Math.max(width, height) * (options.minSideFraction ?? 0.006));
  const maxAspect = options.maxAspect ?? DEFAULT_MAX_ASPECT;

  const counters: Array<{ minX: number; minY: number; maxX: number; maxY: number }> = [];
  const outlined = dropTinyOutliers(detectOutlinedStalls(image, options, counters));
  // Letters and icons are solid colour too, so colour blocks must be clearly bigger than text to count as stalls.
  const filledMinSide = Math.max(minSide, 5, Math.max(width, height) * COLOUR_MIN_SIDE_FRACTION);
  // The paper inside a letter is also a flat-colour block; it is no more a stall for being found a second way.
  const filled = detectFilledStalls(image, filledMinSide, maxAspect).filter((s) => {
    const b = boxOf(s);
    return !counters.some((c) => {
      const ix = Math.min(c.maxX + 1, b.maxX) - Math.max(c.minX, b.minX);
      const iy = Math.min(c.maxY + 1, b.maxY) - Math.max(c.minY, b.minY);
      return ix > 0 && iy > 0 && ix * iy > 0.5 * Math.min((c.maxX - c.minX + 1) * (c.maxY - c.minY + 1), b.area);
    });
  });
  if (filled.length === 0) return dropNestedFixtures(outlined);

  // A filled block that sits on a stall already found from its outline is the same stall.
  const known = outlined.map(boxOf);
  const fresh = filled.filter((s) => {
    const b = boxOf(s);
    return !known.some((k) => {
      const ix = Math.min(k.maxX, b.maxX) - Math.max(k.minX, b.minX);
      const iy = Math.min(k.maxY, b.maxY) - Math.max(k.minY, b.minY);
      return ix > 0 && iy > 0 && ix * iy > 0.5 * Math.min(k.area, b.area);
    });
  });

  // Colour blocks far bigger or smaller than the typical stall are zones, legends and icons.
  const sizes = outlined.concat(fresh).map((s) => boxOf(s).area).sort((a, b) => a - b);
  if (sizes.length < 6) return dropNestedFixtures(outlined.concat(fresh));
  const median = sizes[Math.floor(sizes.length / 2)];
  const kept = fresh.filter((s) => {
    const a = boxOf(s).area;
    return a <= median * SIZE_OUTLIER_FACTOR && a >= median / SIZE_OUTLIER_FACTOR;
  });
  return dropNestedFixtures(outlined.concat(kept));
}
