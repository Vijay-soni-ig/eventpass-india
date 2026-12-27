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

/** The first moment of a calendar day in the given timezone: the earliest one whose local day is that day. */
function startOfLocalDay(day: string, timezone: string): Date {
  // No timezone is further than 14 hours from UTC, and offsets are whole quarter hours.
  const quarter = 15 * 60_000;
  const midnight = Date.parse(`${day}T00:00:00.000Z`) / quarter;
  let low = midnight - 57;
  let high = midnight + 57;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDay(new Date(middle * quarter), timezone) >= day) high = middle;
    else low = middle;
  }
  return new Date(high * quarter);
}

/** From the first moment of a local calendar day up to, not including, the first moment of the next. */
export function localDayRange(day: string, timezone: string): { from: Date; to: Date } {
  const next = new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
  return { from: startOfLocalDay(day, timezone), to: startOfLocalDay(next, timezone) };
}

/** True when the moment is after the event's last day (the event is over). */
export function isAfterLastDay(endDate: Date | null, moment: Date, timezone: string): boolean {
  if (!endDate) return true;
  return localDay(moment, timezone) > isoDay(endDate);
}

/**
 * Whether a ticket's QR code (and PDF) can still be shown: an unused ticket, or one already checked in while its
 * event, or its chosen visit day, is still running. A multi-day ticket comes back once a day, and exhibitors scan
 * checked-in visitors to capture leads, so the code must not disappear at the first scan.
 * `lastDay` is the visit date, else the event's end date, else its start date.
 */
export function ticketShowsQr(status: string, lastDay: Date | null, moment: Date, timezone: string): boolean {
  if (status === "ACTIVE") return true;
  return status === "USED" && !isAfterLastDay(lastDay, moment, timezone);
}
