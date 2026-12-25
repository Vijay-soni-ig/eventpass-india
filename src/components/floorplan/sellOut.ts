/**
 * The sell-out replay: the stalls of a hall in the order they were taken, played back over a few seconds.
 * Pure, so the timing can be tested without a browser.
 */

/** How long one playback lasts. */
export const REPLAY_MS = 15_000;
/** The replay advances in this many steps, so the 3D hall is rebuilt a few times a second rather than every frame. */
export const REPLAY_STEPS = 45;

export interface SellOutEntry {
  stallId: string;
  /** Milliseconds since 1970. */
  at: number;
}

export interface SellOut {
  /** Timed stalls, earliest first. */
  entries: SellOutEntry[];
  /** Taken stalls with no known time: they appear at the end. */
  untimed: string[];
  first: number;
  last: number;
}

/**
 * The replay for the stalls on one plan. `takenAt` maps stall id to when it was taken (ISO), or null when it is taken
 * but the time is unknown; stalls missing from it are free. Fewer than two timed stalls make no replay.
 */
export function buildSellOut(stallIds: string[], takenAt: ReadonlyMap<string, string | null>): SellOut | null {
  const entries: SellOutEntry[] = [];
  const untimed: string[] = [];
  for (const stallId of stallIds) {
    if (!takenAt.has(stallId)) continue;
    const at = Date.parse(takenAt.get(stallId) ?? "");
    if (Number.isFinite(at)) entries.push({ stallId, at });
    else untimed.push(stallId);
  }
  if (entries.length < 2) return null;
  entries.sort((a, b) => a.at - b.at || a.stallId.localeCompare(b.stallId));
  return { entries, untimed, first: entries[0].at, last: entries[entries.length - 1].at };
}

/** The moment shown at a step (0 … REPLAY_STEPS): evenly between the first and the last booking. */
export function timeAtStep(sellOut: SellOut, step: number): number {
  const t = Math.min(1, Math.max(0, step / REPLAY_STEPS));
  return sellOut.first + (sellOut.last - sellOut.first) * t;
}

/** The stalls taken by a moment; at the last step the untimed ones too, so the replay ends on the real hall. */
export function takenBy(sellOut: SellOut, at: number, final = false): Set<string> {
  const taken = new Set<string>();
  for (const entry of sellOut.entries) {
    if (entry.at > at) break;
    taken.add(entry.stallId);
  }
  if (final) for (const id of sellOut.untimed) taken.add(id);
  return taken;
}
