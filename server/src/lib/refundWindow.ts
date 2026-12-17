/**
 * Refund windows. An organizer can set "no refund requests within N hours of the event start" on an event.
 * Without a number there is no automatic cutoff and the organizer judges each request, as before.
 *
 * Event dates are date-only, with an optional start time in the event's own timezone. An event with no start
 * time is treated as starting at midnight at the beginning of its first day, which is the strict reading: the
 * window closes earlier, never later, than a visitor might assume.
 */

/** The offset (ms) of a timezone from UTC at the given moment. Falls back to India time for an unknown zone. */
function zoneOffsetMs(moment: Date, timezone: string): number {
  const read = (zone: string) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(moment);
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - Math.floor(moment.getTime() / 1000) * 1000;
  };
  try { return read(timezone); } catch { return read("Asia/Kolkata"); }
}

/** The moment the event starts, or null when it has no start date. */
export function eventStartInstant(event: { startDate: Date | null; startTime: string | null; timezone: string | null }): Date | null {
  if (!event.startDate) return null;
  const day = event.startDate.toISOString().slice(0, 10);
  const match = /^(\d{2}):(\d{2})$/.exec(event.startTime ?? "");
  const [hour, minute] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  const [year, month, date] = day.split("-").map(Number);
  const wall = Date.UTC(year, month - 1, date, hour, minute);
  const timezone = event.timezone || "Asia/Kolkata";
  // The offset depends on the instant itself, so settle it with a second pass (matters around daylight saving).
  let instant = wall - zoneOffsetMs(new Date(wall), timezone);
  instant = wall - zoneOffsetMs(new Date(instant), timezone);
  return new Date(instant);
}

export interface RefundWindow {
  /** True when the organizer set a cutoff. */
  enforced: boolean;
  /** When refund requests stop; null without a cutoff or without a start date. */
  closesAt: Date | null;
  /** True while a request can still be made. */
  open: boolean;
}

export function refundWindowOf(
  event: { startDate: Date | null; startTime: string | null; timezone: string | null; refundCutoffHours: number | null },
  now: Date = new Date(),
): RefundWindow {
  if (event.refundCutoffHours === null || event.refundCutoffHours === undefined) return { enforced: false, closesAt: null, open: true };
  const start = eventStartInstant(event);
  if (!start) return { enforced: true, closesAt: null, open: true };
  const closesAt = new Date(start.getTime() - event.refundCutoffHours * 60 * 60 * 1000);
  return { enforced: true, closesAt, open: now.getTime() < closesAt.getTime() };
}

/** The sentence a visitor reads when the window has closed. */
export function refundWindowClosedMessage(closesAt: Date, timezone: string | null): string {
  const when = new Intl.DateTimeFormat("en-IN", { timeZone: timezone || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(closesAt);
  return `Refund requests for this event closed on ${when}. Contact the organizer if something unexpected happened.`;
}
