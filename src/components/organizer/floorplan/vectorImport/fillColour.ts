import type { RasterImage } from "./rasterDetect";
import type { Point } from "./types";

export type Rgb = [number, number, number];

/** How far (straight-line RGB distance) a colour may be from a numbered stall's fill and still count as the same fill. */
export const SAME_FILL_DISTANCE = 22;
/** A fill must be seen on at least this many numbered stalls to count as "what a stall looks like on this plan". */
export const MIN_STALLS_PER_FILL = 2;

const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * The colour a stall is filled with: the most common colour in its middle, ignoring dark pixels (the number and
 * the outline). Null when the box has no pixels to look at.
 */
export function dominantFill(image: RasterImage, points: Point[]): Rgb | null {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const insetX = (x1 - x0) * 0.2;
  const insetY = (y1 - y0) * 0.2;
  const left = Math.max(0, Math.floor(x0 + insetX));
  const right = Math.min(image.width - 1, Math.ceil(x1 - insetX));
  const top = Math.max(0, Math.floor(y0 + insetY));
  const bottom = Math.min(image.height - 1, Math.ceil(y1 - insetY));
  if (right < left || bottom < top) return null;
  const step = Math.max(1, Math.floor(Math.sqrt(((right - left + 1) * (bottom - top + 1)) / 400)));

  const collect = (skipDark: boolean) => {
    const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
    for (let y = top; y <= bottom; y += step) {
      for (let x = left; x <= right; x += step) {
        const p = (y * image.width + x) * 4;
        const r = image.data[p];
        const g = image.data[p + 1];
        const b = image.data[p + 2];
        if (skipDark && 0.299 * r + 0.587 * g + 0.114 * b < 100) continue;
        const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
        const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
        bin.n += 1;
        bin.r += r;
        bin.g += g;
        bin.b += b;
        bins.set(key, bin);
      }
    }
    let best: { n: number; r: number; g: number; b: number } | null = null;
    for (const bin of bins.values()) if (!best || bin.n > best.n) best = bin;
    return best;
  };
  // A stall filled with a dark colour has no light pixels; fall back to everything.
  const best = collect(true) ?? collect(false);
  return best ? [best.r / best.n, best.g / best.n, best.b / best.n] : null;
}

/** Outlines are thin and anti-aliased, so their colour is only roughly known; a wider match than for fills. */
export const SAME_OUTLINE_DISTANCE = 55;

/**
 * The colour a box is outlined with: the darkest quarter of the pixels in a thin band along its edge. Null when
 * the box is too small to have an edge band.
 */
export function outlineColour(image: RasterImage, points: Point[]): Rgb | null {
  const samples: { luma: number; rgb: Rgb }[] = [];
  const band = 2;
  for (let i = 0; i < points.length; i += 1) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 4) continue;
    const steps = Math.max(2, Math.floor(length));
    const nx = -(by - ay) / length;
    const ny = (bx - ax) / length;
    for (let s = 0; s <= steps; s += 1) {
      const px = ax + ((bx - ax) * s) / steps;
      const py = ay + ((by - ay) * s) / steps;
      for (let d = -band; d <= band; d += 1) {
        const x = Math.round(px + nx * d);
        const y = Math.round(py + ny * d);
        if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
        const p = (y * image.width + x) * 4;
        const r = image.data[p];
        const g = image.data[p + 1];
        const b = image.data[p + 2];
        samples.push({ luma: 0.299 * r + 0.587 * g + 0.114 * b, rgb: [r, g, b] });
      }
    }
  }
  if (samples.length < 8) return null;
  samples.sort((a, b) => a.luma - b.luma);
  const take = Math.max(1, Math.floor(samples.length / 4));
  const sum: Rgb = [0, 0, 0];
  for (let i = 0; i < take; i += 1) for (let c = 0; c < 3; c += 1) sum[c] += samples[i].rgb[c];
  return [sum[0] / take, sum[1] / take, sum[2] / take];
}

/**
 * Stalls on one plan share a few fill colours (white, a tier colour, "reserved"). Given the fills of the numbered
 * stalls, returns the indexes of other shapes whose fill matches none of them: the catering, lounge, legend and
 * room boxes that are drawn in their own colours. Returns nothing when the numbered stalls are too few to tell.
 */
export function oddFills(fills: (Rgb | null)[], numbered: ReadonlySet<number>, minNumbered: number, tolerance = SAME_FILL_DISTANCE): Set<number> {
  const odd = new Set<number>();
  const anchors = Array.from(numbered).map((i) => fills[i]).filter((f): f is Rgb => f !== null);
  if (anchors.length < minNumbered) return odd;
  // Group the numbered stalls' fills; keep the colours that several stalls share.
  const groups: { colour: Rgb; n: number }[] = [];
  for (const colour of anchors) {
    const group = groups.find((g) => distance(g.colour, colour) <= tolerance);
    if (group) group.n += 1;
    else groups.push({ colour, n: 1 });
  }
  const stallFills = groups.filter((g) => g.n >= MIN_STALLS_PER_FILL).map((g) => g.colour);
  if (stallFills.length === 0) return odd;
  fills.forEach((fill, i) => {
    if (numbered.has(i) || !fill) return;
    if (!stallFills.some((c) => distance(c, fill) <= tolerance)) odd.add(i);
  });
  return odd;
}
