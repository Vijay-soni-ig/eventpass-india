export type SeriesInterval = "weekly" | "fortnightly" | "monthly";

export interface SeriesRow { startDate: string; city: string }

const MAX_DATES = 12;

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonths(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString().slice(0, 10);
}

/** The dates that follow `first`, `count` of them, one interval apart (a monthly one on the 31st lands on each month's last day if shorter). */
export function followingDates(first: string, interval: SeriesInterval, count: number): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first)) return [];
  const n = Math.max(0, Math.min(MAX_DATES, Math.floor(count)));
  return Array.from({ length: n }, (_, i) => {
    const step = i + 1;
    return interval === "monthly" ? addMonths(first, step) : addDays(first, step * (interval === "weekly" ? 7 : 14));
  });
}

/** Rows ready to send: only those with a date, blank cities left out. */
export function cleanSeriesRows(rows: SeriesRow[]): Array<{ startDate: string; city?: string }> {
  return rows
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.startDate))
    .map((row) => (row.city.trim() ? { startDate: row.startDate, city: row.city.trim() } : { startDate: row.startDate }));
}

export const MAX_SERIES_DATES = MAX_DATES;
