import type { RectCandidate } from "./types";

/** Need at least this many numbered stalls before they can say what a stall looks like on this plan. */
export const MIN_NUMBERED = 5;
/** A shape whose area is this many times bigger or smaller than the typical numbered stall is probably not a stall. */
export const SIZE_BAND = 5;
/** With this many numbered stalls the typical size is well established, so the band can be narrower. */
export const MANY_NUMBERED = 15;
export const SIZE_BAND_MANY = 3;
/**
 * Doors, windows and wall details are small boxes that look like narrow stalls. When the numbered stalls are all about
 * one size (the 80th percentile of their areas is at most this many times the 20th), a box under UNIFORM_SMALLEST of
 * the typical stall is one of those, not a stall. Plans priced by size (stalls of many sizes) keep the wide band.
 */
export const UNIFORM_SPREAD = 3.5;
export const UNIFORM_SMALLEST = 0.45;
export const MIN_FOR_UNIFORM = 10;

const area = (c: RectCandidate) => c.width * c.height;

/** Two upright boxes of about the same size that touch along a side (a gap of a pixel or two), side by side or stacked. */
function touchesAlike(a: RectCandidate, b: RectCandidate): boolean {
  if (a.rotation % 90 !== 0 || b.rotation % 90 !== 0) return false;
  const ratio = area(a) / Math.max(1e-9, area(b));
  if (ratio < 0.6 || ratio > 1.6) return false;
  const gap = Math.max(2, 0.3 * Math.min(a.width, a.height, b.width, b.height));
  const dx = Math.abs(a.cx - b.cx) - (a.width + b.width) / 2;
  const dy = Math.abs(a.cy - b.cy) - (a.height + b.height) / 2;
  const overlapX = Math.min(a.width, b.width) - Math.abs(a.cx - b.cx) + Math.abs(a.width - b.width) / 2;
  const overlapY = Math.min(a.height, b.height) - Math.abs(a.cy - b.cy) + Math.abs(a.height - b.height) / 2;
  const alongX = dx <= gap && dx > -gap && overlapY >= 0.7 * Math.min(a.height, b.height);
  const alongY = dy <= gap && dy > -gap && overlapX >= 0.7 * Math.min(a.width, b.width);
  return alongX || alongY;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Once the numbers on a plan image have been read, the numbered shapes show what a stall looks like on that plan.
 * Shapes without a number and far outside that size (chairs, tables, rooms, legend icons, the building outline) are
 * returned so the review screen can untick them. Plans where fewer than MIN_NUMBERED stalls were read are left alone:
 * there is nothing reliable to compare against. Nothing is removed, only unticked, and shapes that were numbered are
 * never flagged. `words` are the boxes found to hold a plain word instead of a number.
 */
export function unlikeNumberedStalls(
  candidates: RectCandidate[],
  numbered: ReadonlySet<string>,
  words: ReadonlySet<string> = new Set(),
  /** The code read for each numbered shape. Reads without a digit are often stray marks, so they do not set the typical size. */
  codes?: ReadonlyMap<string, string>,
): Set<string> {
  const flagged = new Set<string>();
  const numberedShapes = candidates.filter((c) => numbered.has(c.id) && area(c) > 0);
  if (numberedShapes.length < MIN_NUMBERED) return flagged;
  const withDigit = codes ? numberedShapes.filter((c) => /[0-9]/.test(codes.get(c.id) ?? "")) : numberedShapes;
  const anchors = withDigit.length >= MIN_NUMBERED ? withDigit : numberedShapes;
  // A box holding a word on a plan of numbered stalls ("Catering", "Refreshments") is not a stall, whatever its size.
  for (const c of candidates) if (words.has(c.id) && !numbered.has(c.id)) flagged.add(c.id);
  const typical = median(anchors.map(area));
  const band = anchors.length >= MANY_NUMBERED ? SIZE_BAND_MANY : SIZE_BAND;
  const sizes = anchors.map(area).sort((a, b) => a - b);
  const spread = sizes[Math.floor(sizes.length * 0.8)] / sizes[Math.floor(sizes.length * 0.2)];
  const uniform = anchors.length >= MIN_FOR_UNIFORM && spread <= UNIFORM_SPREAD;
  // One size of stall: judge small boxes against the typical stall. Stalls of several sizes: against the smaller stalls,
  // not the typical one (the middle of a plan with 2 m2 to 18 m2 stalls says nothing about its smallest real stall).
  const smallCutoff = uniform ? typical * Math.max(UNIFORM_SMALLEST, 1 / band) : sizes[Math.floor(sizes.length * 0.2)] / band;
  const small = new Set<string>();
  for (const c of candidates) {
    if (numbered.has(c.id) || flagged.has(c.id)) continue;
    const a = area(c);
    if (a > typical * band) flagged.add(c.id);
    else if (a < smallCutoff) small.add(c.id);
  }
  // Small stalls come in rows or columns that touch (a block of 2 m2 booths); doors, windows and table icons stand alone
  // or have gaps between them. A small box that touches a box of its own size is kept.
  for (const id of small) {
    const c = candidates.find((k) => k.id === id);
    if (!c || !candidates.some((other) => other.id !== id && touchesAlike(c, other))) flagged.add(id);
  }
  return flagged;
}
