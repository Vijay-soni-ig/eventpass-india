import type { RectCandidate } from "./types";

/** Need at least this many numbered stalls before they can say what a stall looks like on this plan. */
export const MIN_NUMBERED = 5;
/** A shape whose area is this many times bigger or smaller than the typical numbered stall is probably not a stall. */
export const SIZE_BAND = 5;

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
  for (const c of candidates) {
    if (numbered.has(c.id) || flagged.has(c.id)) continue;
    const a = area(c);
    if (a > typical * SIZE_BAND || a * SIZE_BAND < typical) flagged.add(c.id);
  }
  return flagged;
}
