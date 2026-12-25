/** Helpers for the organizer's live stall map: totals, a recency "heat" for booked stalls, and a short activity feed. */

export interface LiveStall {
  id: string;
  code: string | null;
  stallType: string | null;
  zone: string | null;
  price: number;
  status: "available" | "reserved" | "sold";
  reservedAt: string | null;
  updatedAt: string;
  /** When the stall was first taken (first paid booking, else reservation); null while free or when unknown. */
  takenAt?: string | null;
  exhibitorName: string | null;
  holdActive: boolean;
  heldForName: string | null;
}

export interface LiveSummary {
  total: number;
  /** Free and not held. */
  available: number;
  held: number;
  reserved: number;
  sold: number;
  /** Sold stalls' price; money still in play is `reservedValue`. */
  soldValue: number;
  reservedValue: number;
  /** Share of stalls that are no longer free (reserved, sold or held), 0-100. */
  bookedPercent: number;
}

export function summarizeLive(stalls: LiveStall[]): LiveSummary {
  let available = 0;
  let held = 0;
  let reserved = 0;
  let sold = 0;
  let soldValue = 0;
  let reservedValue = 0;
  for (const stall of stalls) {
    if (stall.status === "sold") {
      sold += 1;
      soldValue += stall.price;
    } else if (stall.status === "reserved") {
      reserved += 1;
      reservedValue += stall.price;
    } else if (stall.holdActive) held += 1;
    else available += 1;
  }
  const total = stalls.length;
  return { total, available, held, reserved, sold, soldValue, reservedValue, bookedPercent: total === 0 ? 0 : Math.round(((total - available) / total) * 100) };
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Heat bands, hottest first: [maximum age, intensity 0-1]. Anything older than a week is the faintest band. */
const HEAT_BANDS: Array<[number, number]> = [
  [HOUR, 1],
  [6 * HOUR, 0.8],
  [DAY, 0.6],
  [3 * DAY, 0.4],
  [7 * DAY, 0.25],
];
export const COLDEST_HEAT = 0.12;

/** How "hot" a stall's latest booking activity is: 1 within the hour, fading to 0.12 after a week; 0 for stalls nobody has. */
export function heatLevel(stall: Pick<LiveStall, "status" | "updatedAt">, now: number = Date.now()): number {
  if (stall.status === "available") return 0;
  const age = now - new Date(stall.updatedAt).getTime();
  if (!Number.isFinite(age)) return COLDEST_HEAT;
  for (const [limit, level] of HEAT_BANDS) if (age <= limit) return level;
  return COLDEST_HEAT;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const diff = now - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 60_000) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h ago`;
  const days = Math.floor(diff / DAY);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** The latest booked stalls (reserved or sold), newest first. */
export function recentActivity(stalls: LiveStall[], limit = 8): LiveStall[] {
  return stalls
    .filter((s) => s.status !== "available")
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, limit);
}

/** Lead scans at one stall: in the last 15 minutes and the last hour. */
export interface StallPulse {
  stallId: string;
  last15: number;
  last60: number;
}

/**
 * How lively each stall is right now, 0 (no scans in the last hour) to 1 (the busiest stall), weighting the last
 * 15 minutes double so the map follows the crowd. Every stall with any scan shows at least COLDEST_HEAT.
 */
export function pulseLevels(pulse: StallPulse[]): Map<string, number> {
  const score = (p: StallPulse) => p.last60 + p.last15;
  const top = Math.max(0, ...pulse.map(score));
  const levels = new Map<string, number>();
  if (top === 0) return levels;
  for (const p of pulse) if (score(p) > 0) levels.set(p.stallId, Math.max(COLDEST_HEAT, score(p) / top));
  return levels;
}

/** The busiest stalls in the last hour, most scans first (the last 15 minutes break ties). */
export function busiestStalls<T extends { id: string }>(stalls: T[], pulse: StallPulse[], limit = 5): Array<{ stall: T; pulse: StallPulse }> {
  const byId = new Map(pulse.map((p) => [p.stallId, p]));
  return stalls
    .map((stall) => ({ stall, pulse: byId.get(stall.id) }))
    .filter((row): row is { stall: T; pulse: StallPulse } => !!row.pulse && row.pulse.last60 > 0)
    .sort((a, b) => b.pulse.last60 - a.pulse.last60 || b.pulse.last15 - a.pulse.last15)
    .slice(0, limit);
}

/** Booked stalls with no scans in the last hour: where an organizer might send visitors or check on the exhibitor. */
export function quietStalls<T extends Pick<LiveStall, "id" | "status" | "code">>(stalls: T[], pulse: StallPulse[], limit = 8): T[] {
  const active = new Set(pulse.filter((p) => p.last60 > 0).map((p) => p.stallId));
  return stalls
    .filter((stall) => stall.status !== "available" && !active.has(stall.id))
    .sort((a, b) => (a.code ?? "").localeCompare(b.code ?? "", undefined, { numeric: true }))
    .slice(0, limit);
}
