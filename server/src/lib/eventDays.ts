/**
 * Day logic for events that run on more than one day (a three-day fair, a weekend conference).
 * Event.startDate/endDate are date-only values; "today" is the calendar day in the event's own timezone.
 */
function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isMultiDayEvent(startDate: Date | null, endDate: Date | null): boolean {
  return Boolean(startDate && endDate && isoDay(endDate) > isoDay(startDate));
}

/** The calendar day (YYYY-MM-DD) of a moment in the given timezone. */
export function localDay(moment: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(moment);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(moment);
  }
}

/** True when the moment is after the event's last day (the event is over). */
export function isAfterLastDay(endDate: Date | null, moment: Date, timezone: string): boolean {
  if (!endDate) return true;
  return localDay(moment, timezone) > isoDay(endDate);
}
