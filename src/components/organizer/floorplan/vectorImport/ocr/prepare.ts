import type { Point } from "../types";
import type { RasterImage } from "../rasterDetect";
import { otsuThreshold } from "../rasterDetect";

/** A single-channel (0 = black, 255 = white) picture. */
export interface GrayImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Share of a stall's length/width, on each side, that is skipped so outlines and anti-aliasing stay out of the crop. */
const INSET = 0.08;
/** Crops are scaled so lettering is big enough for the recogniser but never huge. */
const MIN_CROP_SIDE = 56;
const MAX_CROP_SIDE = 220;
const MAX_UPSCALE = 5;
/** White margin added around the lettering; the recogniser needs breathing room. */
const PAD = 14;
/** Fraction of "ink" pixels outside which a crop is blank or not lettering (an empty stall, a solid block). */
const MIN_INK = 0.004;
const MAX_INK = 0.5;

function grayAt(image: RasterImage, x: number, y: number): number {
  const xi = Math.min(image.width - 1, Math.max(0, x));
  const yi = Math.min(image.height - 1, Math.max(0, y));
  const p = (yi * image.width + xi) * 4;
  const d = image.data;
  if (d[p + 3] < 128) return 255;
  return 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
}

/** Catmull-Rom weights for the four samples around a fractional position (t in 0..1 between the middle two). */
function cubicWeights(t: number): [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
}

/** Bicubic gray sample at a fractional pixel position: sharper than bilinear when small lettering is enlarged. */
function sample(image: RasterImage, fx: number, fy: number): number {
  const x0 = Math.floor(fx - 0.5);
  const y0 = Math.floor(fy - 0.5);
  const wx = cubicWeights(fx - 0.5 - x0);
  const wy = cubicWeights(fy - 0.5 - y0);
  let total = 0;
  for (let j = 0; j < 4; j += 1) {
    let row = 0;
    for (let i = 0; i < 4; i += 1) row += wx[i] * grayAt(image, x0 - 1 + i, y0 - 1 + j);
    total += wy[j] * row;
  }
  return Math.max(0, Math.min(255, total));
}

/**
 * Cuts the inside of one detected stall out of the plan image and straightens it, so a tilted stall reads
 * like an upright one. `corners` are the shape's four corners in order (as the detector produces them).
 * Returns null when the stall is too small to hold lettering.
 */
export function cropStall(image: RasterImage, corners: Point[]): GrayImage | null {
  if (corners.length < 4) return null;
  const [p0, p1, , p3] = corners;
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const vx = p3[0] - p0[0];
  const vy = p3[1] - p0[1];
  const w = Math.hypot(ux, uy);
  const h = Math.hypot(vx, vy);
  if (!(w > 0) || !(h > 0)) return null;
  const innerW = w * (1 - 2 * INSET);
  const innerH = h * (1 - 2 * INSET);
  if (innerW < 6 || innerH < 6) return null;

  // Scale the shorter inner side into a sensible range.
  const shorter = Math.min(innerW, innerH);
  let scale = 1;
  if (shorter < MIN_CROP_SIDE) scale = Math.min(MAX_UPSCALE, MIN_CROP_SIDE / shorter);
  else if (Math.max(innerW, innerH) > MAX_CROP_SIDE * 2) scale = (MAX_CROP_SIDE * 2) / Math.max(innerW, innerH);
  const outW = Math.max(8, Math.min(MAX_CROP_SIDE * 3, Math.round(innerW * scale)));
  const outH = Math.max(8, Math.min(MAX_CROP_SIDE * 3, Math.round(innerH * scale)));

  const data = new Uint8Array(outW * outH);
  for (let j = 0; j < outH; j += 1) {
    const tv = INSET + ((j + 0.5) / outH) * (1 - 2 * INSET);
    for (let i = 0; i < outW; i += 1) {
      const tu = INSET + ((i + 0.5) / outW) * (1 - 2 * INSET);
      const x = p0[0] + ux * tu + vx * tv;
      const y = p0[1] + uy * tu + vy * tv;
      data[j * outW + i] = Math.round(sample(image, x, y));
    }
  }
  return { width: outW, height: outH, data };
}

/** Quarter turn clockwise, for lettering printed along a tall stall. */
export function rotateQuarter(image: GrayImage): GrayImage {
  const { width, height, data } = image;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // (x, y) -> (height - 1 - y, x) in a picture that is now `height` wide and `width` tall.
      out[x * height + (height - 1 - y)] = data[y * width + x];
    }
  }
  return { width: height, height: width, data: out };
}

export interface OcrBitmap {
  width: number;
  height: number;
  /** RGBA, ready for ImageData / canvas. */
  data: Uint8ClampedArray;
}

/**
 * Dark lettering on a clean white page. Whichever of the two tones is the minority (the lettering) becomes dark, so
 * white numbers on a coloured block and black numbers on white come out the same; the background is flattened to white
 * and the anti-aliased edges in between are kept, because small numbers rely on them. Returns null when the crop holds
 * no lettering (an empty stall) or is mostly solid (not lettering).
 */
export function toOcrBitmap(gray: GrayImage, textHeight = TARGET_TEXT_HEIGHT): OcrBitmap | null {
  const { width, height, data } = gray;
  const total = width * height;
  if (total === 0) return null;
  const threshold = otsuThreshold(data);
  let dark = 0;
  for (let i = 0; i < total; i += 1) if (data[i] <= threshold) dark += 1;
  const inkIsDark = dark <= total - dark;
  const ink = inkIsDark ? dark : total - dark;
  const share = ink / total;
  if (share < MIN_INK || share > MAX_INK) return null;

  // Normalise so lettering is dark, then stretch [darkest .. just past the threshold] onto [0 .. 255].
  const norm = (g: number) => (inkIsDark ? g : 255 - g);
  // The ink/paper boundary in the normalised picture (ink is below it, paper above).
  const boundary = inkIsDark ? threshold : 255 - threshold;
  let lo = 255;
  for (let i = 0; i < total; i += 1) lo = Math.min(lo, norm(data[i]));
  const hi = Math.min(255, Math.max(lo + 1, boundary + BACKGROUND_MARGIN));

  // Flatten to dark-on-white grey levels first.
  const flat = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    flat[i] = Math.max(0, Math.min(255, Math.round(((norm(data[i]) - lo) / (hi - lo)) * 255)));
  }
  return finishBitmap({ width, height, data: flat }, textHeight);
}

/** Lettering is brought to this height; the recogniser is most accurate on text around 30-50px tall. */
export const TARGET_TEXT_HEIGHT = 40;
/** Other heights tried, in order, when a read at the standard height is not usable. */
export const RETRY_TEXT_HEIGHTS = [28, 64];
const MIN_TEXT_SCALE = 0.4;
const MAX_TEXT_SCALE = 5;
/** Grey levels darker than this count as lettering when measuring its extent. */
const INK_LEVEL = 190;

/**
 * Where the stall number is. A stall often carries more than the number (an area such as "6 m²", a name, a
 * price); the number is the largest line of lettering, so the box is limited to that line. Outline pieces that
 * run the whole length of the crop are ignored. Null when nothing that looks like lettering is left.
 */
function letteringBounds(flat: GrayImage): { minX: number; maxX: number; minY: number; maxY: number } | null {
  const { width, height, data } = flat;
  const inked = (x: number, y: number) => data[y * width + x] < INK_LEVEL;
  // Outline pieces: columns or rows that are ink nearly end to end.
  const colInk = new Array<number>(width).fill(0);
  const rowInk = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (inked(x, y)) {
        colInk[x] += 1;
        rowInk[y] += 1;
      }
    }
  }
  // Only near the crop's edge: a tall digit such as "1" in a small stall is ink end to end as well.
  const edgeX = Math.max(3, Math.round(width * 0.12));
  const edgeY = Math.max(3, Math.round(height * 0.12));
  const border = (x: number, y: number) =>
    ((x < edgeX || x >= width - edgeX) && colInk[x] > height * 0.85) || ((y < edgeY || y >= height - edgeY) && rowInk[y] > width * 0.85);

  // Ink per row, outlines left out, then runs of rows (a one-row gap does not split a line).
  const rows = new Array<{ count: number; minX: number; maxX: number }>(height);
  for (let y = 0; y < height; y += 1) {
    let count = 0;
    let minX = width;
    let maxX = -1;
    for (let x = 0; x < width; x += 1) {
      if (!inked(x, y) || border(x, y)) continue;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    rows[y] = { count, minX, maxX };
  }
  const runs: { top: number; bottom: number }[] = [];
  let top = -1;
  let last = -1;
  for (let y = 0; y < height; y += 1) {
    if (rows[y].count === 0) continue;
    if (top >= 0 && y - last > 2) {
      runs.push({ top, bottom: last });
      top = y;
    } else if (top < 0) top = y;
    last = y;
  }
  if (top >= 0) runs.push({ top, bottom: last });
  // Specks a pixel or two tall are noise, unless they are all there is.
  const real = runs.filter((r) => r.bottom - r.top + 1 >= 4);
  const candidates = real.length > 0 ? real : runs;
  if (candidates.length === 0) return null;
  // The tallest line is the number; on a tie the upper one.
  const best = candidates.reduce((a, b) => (b.bottom - b.top > a.bottom - a.top ? b : a));
  let minX = width;
  let maxX = -1;
  for (let y = best.top; y <= best.bottom; y += 1) {
    if (rows[y].count === 0) continue;
    minX = Math.min(minX, rows[y].minX);
    maxX = Math.max(maxX, rows[y].maxX);
  }
  if (maxX < minX) return null;
  return { minX, maxX, minY: best.top, maxY: best.bottom };
}

/** Crops to the lettering, rescales it to a standard height (stall size says nothing about text size) and pads it. */
function finishBitmap(flat: GrayImage, textHeight: number): OcrBitmap | null {
  const { width, height, data } = flat;
  const bounds = letteringBounds(flat);
  if (!bounds) return null;
  const { minX, maxX, minY, maxY } = bounds;
  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  // Smaller than a few pixels is a speck, not a character.
  if (boxH < 4 || boxW < 2) return null;

  const scale = Math.max(MIN_TEXT_SCALE, Math.min(MAX_TEXT_SCALE, textHeight / boxH));
  const textW = Math.max(1, Math.round(boxW * scale));
  const textH = Math.max(1, Math.round(boxH * scale));
  const outW = textW + 2 * PAD;
  const outH = textH + 2 * PAD;
  const out = new Uint8ClampedArray(outW * outH * 4).fill(255);
  const at = (x: number, y: number) => data[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
  for (let j = 0; j < textH; j += 1) {
    const fy = minY + ((j + 0.5) / textH) * boxH - 0.5;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    for (let i = 0; i < textW; i += 1) {
      const fx = minX + ((i + 0.5) / textW) * boxW - 0.5;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const v = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
      const g = Math.round(v);
      const p = ((j + PAD) * outW + (i + PAD)) * 4;
      out[p] = g;
      out[p + 1] = g;
      out[p + 2] = g;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Grey levels past the ink/paper threshold that still count as paper, so the page ends up clean white. */
const BACKGROUND_MARGIN = 12;
