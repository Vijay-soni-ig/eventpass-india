import type { RectCandidate } from "./types";

export type CodeIssue = "empty" | "too-long" | "duplicate" | "exists";

export const MAX_CODE_LENGTH = 40;

/** Reading order: rows top to bottom (stalls within half a stall height share a row), then left to right. */
export function readingOrder(candidates: RectCandidate[]): RectCandidate[] {
  if (candidates.length === 0) return [];
  const band = Math.max(1e-9, candidates.map((c) => c.height).sort((a, b) => a - b)[Math.floor(candidates.length / 2)] / 2);
  // Sweep top to bottom and start a new row when a stall sits more than half a stall height below the
  // row's first stall. (Rounding onto a fixed grid would split two stalls whose centres straddle a boundary.)
  const rows: RectCandidate[][] = [];
  let anchor = -Infinity;
  for (const c of [...candidates].sort((a, b) => a.cy - b.cy)) {
    if (rows.length === 0 || c.cy - anchor > band) {
      rows.push([]);
      anchor = c.cy;
    }
    rows[rows.length - 1].push(c);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.cx - b.cx));
}

/**
 * A code for every stall: the label read from the file where there is one, otherwise the next
 * free number with the given prefix (from `start`), counting in reading order. Existing exhibition codes and
 * codes already handed out are skipped for the generated ones; labels are kept as written so
 * the organizer sees (and fixes) clashes instead of having them silently renamed.
 * `reuse` hands existing unplaced codes, in the order given, to those of its stalls that have no label, before new names are made up.
 */
export function assignCodes(candidates: RectCandidate[], labels: Map<string, string>, existingCodes: string[], prefix = "S-", start = 1, reuse?: { codes: string[]; ids: Set<string> }): Map<string, string> {
  const taken = new Set(existingCodes.map((c) => c.trim().toLowerCase()));
  const labelsTaken = new Set(Array.from(labels.values(), (label) => label.trim().toLowerCase()));
  labelsTaken.forEach((label) => taken.add(label));
  const pool = (reuse?.codes ?? []).filter((code) => !labelsTaken.has(code.trim().toLowerCase()));
  const codes = new Map<string, string>();
  let n = Math.max(1, Math.floor(start) || 1);
  for (const c of readingOrder(candidates)) {
    const label = labels.get(c.id)?.trim();
    if (label) {
      codes.set(c.id, label);
      continue;
    }
    if (reuse?.ids.has(c.id) && pool.length > 0) {
      codes.set(c.id, pool.shift()!);
      continue;
    }
    let code = `${prefix}${String(n).padStart(3, "0")}`;
    while (taken.has(code.toLowerCase())) {
      n += 1;
      code = `${prefix}${String(n).padStart(3, "0")}`;
    }
    taken.add(code.toLowerCase());
    codes.set(c.id, code);
    n += 1;
  }
  return codes;
}

/** Problem with each stall's code (undefined = fine). Case-insensitive, like the server. */
export function codeIssues(entries: Array<{ id: string; code: string }>, existingCodes: string[]): Map<string, CodeIssue> {
  const existing = new Set(existingCodes.map((c) => c.trim().toLowerCase()));
  const seen = new Set<string>();
  const issues = new Map<string, CodeIssue>();
  for (const { id, code } of entries) {
    const key = code.trim().toLowerCase();
    if (!key) issues.set(id, "empty");
    else if (key.length > MAX_CODE_LENGTH) issues.set(id, "too-long");
    else if (existing.has(key)) issues.set(id, "exists");
    else if (seen.has(key)) issues.set(id, "duplicate");
    seen.add(key);
  }
  return issues;
}
