export function formatEventDate(dateString: string | null | undefined): string {
  if (!dateString) return "TBA";
  return new Date(dateString).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Whole-day span between two ISO dates, inclusive (same day = 1). Null if either date is missing/invalid. */
export function eventDurationDays(startDate: string | null, endDate: string | null): number | null {
  if (!startDate || !endDate) return null;
  const start = new Date(startDate).getTime();
  const end = new Date(endDate).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;
}

/** "12 Dec 2026". Date-only values are stored at UTC midnight, so format in UTC to avoid showing the day before. */
export function formatShortDate(value: string | number | Date | null | undefined, fallback = "—"): string {
  if (value === null || value === undefined || value === "") return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** "12 Dec 2026, 3:45 pm" for timestamps (created, scanned, paid). */
export function formatDateTime(value: string | number | Date | null | undefined, fallback = "—"): string {
  if (value === null || value === undefined || value === "") return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "4 Jan", for a chart where the year is clear from the page. Takes a plain day ("2026-01-04") without moving it to another time zone. */
export function formatDayShort(day: string): string {
  return new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
