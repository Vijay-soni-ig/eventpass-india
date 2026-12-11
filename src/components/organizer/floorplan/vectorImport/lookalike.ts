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
export function unlikeNumberedStalls(candidates: RectCandidate[], numbered: ReadonlySet<string>, words: ReadonlySet<string> = new Set()): Set<string> {
  const flagged = new Set<string>();
  const anchors = candidates.filter((c) => numbered.has(c.id) && area(c) > 0);
  if (anchors.length < MIN_NUMBERED) return flagged;
  // A box holding a word on a plan of numbered stalls ("Catering", "Refreshments") is not a stall, whatever its size.
  for (const c of candidates) if (words.has(c.id) && !numbered.has(c.id)) flagged.add(c.id);
  const typical = median(anchors.map(area));
  const band = anchors.length >= MANY_NUMBERED ? SIZE_BAND_MANY : SIZE_BAND;
  const sizes = anchors.map(area).sort((a, b) => a - b);
  const spread = sizes[Math.floor(sizes.length * 0.8)] / sizes[Math.floor(sizes.length * 0.2)];
  const uniform = anchors.length >= MIN_FOR_UNIFORM && spread <= UNIFORM_SPREAD;
  const smallest = uniform ? Math.max(UNIFORM_SMALLEST, 1 / band) : 1 / band;
  for (const c of candidates) {
    if (numbered.has(c.id) || flagged.has(c.id)) continue;
    const a = area(c);
    if (a > typical * band || a < typical * smallest) flagged.add(c.id);
  }
  return flagged;
}
