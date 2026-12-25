// Countdown maths for "starts in 3d 4h 12m 09s" on event and exhibition pages.
//
// Events store a date-only start (plus an optional "HH:mm" and an IANA timezone, default
// Asia/Kolkata). The countdown targets that wall-clock moment in the event's own timezone, so
// it reads the same for a visitor in any country.

const DEFAULT_TIMEZONE = "Asia/Kolkata";

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** The real instant (epoch ms) of `date` at `time` on the wall clock of `timeZone`; null if the date is unusable. */
export function zonedInstant(date: string | null | undefined, time: string | null | undefined, timeZone?: string | null): number | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!day) return null;
  const clock = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  const guess = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), clock ? Number(clock[1]) : 0, clock ? Number(clock[2]) : 0);
  for (const zone of [timeZone || DEFAULT_TIMEZONE, DEFAULT_TIMEZONE]) {
    try {
      // Offset at the naive guess, then re-read it at the corrected instant (handles DST edges).
      const first = guess - zoneOffsetMs(guess, zone);
      return guess - zoneOffsetMs(first, zone);
    } catch {
      // Unknown timezone name: fall through to the default zone.
    }
  }
  return null;
}

export type EventPhase =
  | { kind: "upcoming"; startsInMs: number }
  | { kind: "live" }
  | { kind: "ended" }
  | { kind: "unknown" };

/** Where `now` falls relative to an event: before the start, during it, or after the last day. */
export function eventPhase(
  event: { startDate?: string | null; endDate?: string | null; startTime?: string | null; endTime?: string | null; timezone?: string | null },
  now: number,
): EventPhase {
  const start = zonedInstant(event.startDate, event.startTime, event.timezone);
  if (start === null) return { kind: "unknown" };
  if (now < start) return { kind: "upcoming", startsInMs: start - now };
  // Without an end time the event runs to the end of its last day.
  const lastDay = event.endDate ?? event.startDate;
  const endClock = event.endTime ?? "23:59";
  const endBase = zonedInstant(lastDay, endClock, event.timezone);
  const end = endBase === null ? null : endBase + (event.endTime ? 0 : 59_000);
  return end !== null && now > end ? { kind: "ended" } : { kind: "live" };
}

export function splitCountdown(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

const unit = (value: number, name: string) => `${value} ${name}${value === 1 ? "" : "s"}`;

/** "Starts in 55 days", "Starts in 3 hours and 20 minutes", "Starts in 12 minutes": one line, no ticking seconds. */
export function startsInLabel(ms: number): string {
  const { days, hours, minutes } = splitCountdown(ms);
  if (days >= 1) return `Starts in ${unit(days, "day")}`;
  if (hours >= 1) return minutes ? `Starts in ${unit(hours, "hour")} and ${unit(minutes, "minute")}` : `Starts in ${unit(hours, "hour")}`;
  return `Starts in ${unit(Math.max(1, minutes), "minute")}`;
}

/**
 * The last moment a refund can be asked for, in the event's own timezone: "Until 11 Feb" when the cutoff falls at
 * midnight (refunds run through the day before), "Until 12 Feb, 10:00 AM" otherwise, "Until it starts" for no cutoff.
 * Null when the event has no usable start date.
 */
export function refundUntilLabel(
  event: { startDate?: string | null; startTime?: string | null; timezone?: string | null },
  cutoffHours: number,
): string | null {
  if (cutoffHours === 0) return "Until it starts";
  const start = zonedInstant(event.startDate, event.startTime, event.timezone);
  if (start === null) return null;
  const cutoff = start - cutoffHours * 3_600_000;
  const timeZone = event.timezone || DEFAULT_TIMEZONE;
  const format = (ms: number, options: Intl.DateTimeFormatOptions) => {
    try { return new Intl.DateTimeFormat("en-IN", { ...options, timeZone }).format(new Date(ms)); }
    catch { return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: DEFAULT_TIMEZONE }).format(new Date(ms)); }
  };
  const clock = format(cutoff, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  if (clock === "00:00") return `Until ${format(cutoff - 1, { day: "numeric", month: "short" })}`;
  return `Until ${format(cutoff, { day: "numeric", month: "short" })}, ${format(cutoff, { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase()}`;
}
