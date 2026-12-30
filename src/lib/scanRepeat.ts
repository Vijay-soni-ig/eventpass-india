/** A code that stays in front of the camera is one scan. It counts again once it has been away this long. */
export const SAME_CODE_AWAY_MS = 3000;

/**
 * Tells a new scan from the same code still held up. The camera reads a ticket about ten times a second, so without
 * this a visitor who was let in would be refused a moment later as "already checked in".
 */
export function createScanGate(awayMs = SAME_CODE_AWAY_MS) {
  let code = "";
  let seenAt = Number.NEGATIVE_INFINITY;
  return {
    isNew(next: string, now: number): boolean {
      const same = next === code && now - seenAt < awayMs;
      if (same) seenAt = now;
      return !same;
    },
    /** Called once the code was really taken: one that came while the last was still being checked is read again. */
    taken(next: string, now: number) {
      code = next;
      seenAt = now;
    },
  };
}
