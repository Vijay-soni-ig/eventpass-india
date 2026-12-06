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
