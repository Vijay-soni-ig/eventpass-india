// Event and Exhibition dates are date-only (@db.Date): "2026-12-12T00:00:00.000Z" means the
// calendar day 12 Dec 2026, whatever the viewer's time zone. Format in UTC so the day never
// shifts, and in en-IN order (12 Dec 2026), never US mm/dd.
import { todayInIndia } from "@/lib/myTickets";

const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const dayMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const dayFormat = { format: (d: Date) => `${weekday.format(d)}, ${dayMonth.format(d)} ${d.getUTCFullYear()}` };
const shortDayFormat = { format: (d: Date) => `${weekday.format(d)}, ${dayMonth.format(d)}` };

const asDate = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00Z`);

/** "Sat, 12 Dec 2026" or "Sat, 12 Dec – Mon, 14 Dec 2026". */
export function formatEventDays(start: string | null | undefined, end?: string | null): string {
  if (!start) return "Date to be announced";
  const first = asDate(start);
  if (!end || end.slice(0, 10) === start.slice(0, 10)) return dayFormat.format(first);
  const last = asDate(end);
  const sameYear = first.getUTCFullYear() === last.getUTCFullYear();
  return `${sameYear ? shortDayFormat.format(first) : dayFormat.format(first)} – ${dayFormat.format(last)}`;
}

export function mapsSearchUrl(location: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;
}

/**
 * Bounds for a visit-date <input type="date">: from the later of today and the
 * first event day, to the last event day. Both are YYYY-MM-DD, which is the only
 * form a date input accepts (a full ISO timestamp is silently ignored).
 */
export function visitDateRange(
  start: string | null | undefined,
  end: string | null | undefined,
  today: string = todayInIndia(),
): { min: string; max: string | undefined } {
  const first = start ? start.slice(0, 10) : today;
  return { min: first > today ? first : today, max: end ? end.slice(0, 10) : undefined };
}

/** At most this many days are offered as buttons; a longer event asks with a date field. */
const MAX_DAY_BUTTONS = 10;

/** The days still open to visit, as YYYY-MM-DD, or none when the event is undated, long or over. */
export function daysToVisit(start: string | null | undefined, end: string | null | undefined, today: string = todayInIndia()): string[] {
  if (!start) return [];
  const { min, max } = visitDateRange(start, end ?? start, today);
  const days: string[] = [];
  for (let day = asDate(min); day.toISOString().slice(0, 10) <= max!; day = new Date(day.getTime() + 86_400_000)) {
    if (days.length === MAX_DAY_BUTTONS) return [];
    days.push(day.toISOString().slice(0, 10));
  }
  return days;
}

/** "Sat, 13 Feb" */
export const formatVisitDay = (day: string): string => shortDayFormat.format(asDate(day));
