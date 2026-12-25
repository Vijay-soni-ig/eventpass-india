// The event schedule as a timeline: entries grouped by day, each marked done, on now, up next or later,
// judged on the event's own wall clock (see zonedInstant).
import { zonedInstant } from "@/lib/eventCountdown";

export interface ScheduleEntry { id: string; date: string; startTime: string | null; endTime: string | null; title: string; description: string | null }
export type EntryState = "done" | "now" | "next" | "later";
export interface TimelineDay<T extends ScheduleEntry = ScheduleEntry> { key: string; entries: Array<T & { state: EntryState }> }

const dayKey = (date: string) => date.slice(0, 10);

/** Groups entries by day in order, and marks where `now` falls. */
export function scheduleTimeline<T extends ScheduleEntry>(entries: T[], now: number, timeZone?: string | null): TimelineDay<T>[] {
  const sorted = [...entries].sort((a, b) => dayKey(a.date).localeCompare(dayKey(b.date)) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
  const span = (entry: T) => {
    const start = zonedInstant(dayKey(entry.date), entry.startTime ?? "00:00", timeZone);
    // Without an end time an entry lasts until the next one starts, or the end of its day.
    const end = entry.endTime ? zonedInstant(dayKey(entry.date), entry.endTime, timeZone) : null;
    return { start, end };
  };
  let nextMarked = false;
  const marked = sorted.map((entry, index) => {
    const { start, end } = span(entry);
    const following = sorted[index + 1];
    const followingStart = following && dayKey(following.date) === dayKey(entry.date) ? span(following).start : null;
    const dayEnd = zonedInstant(dayKey(entry.date), "23:59", timeZone);
    const until = end ?? followingStart ?? (dayEnd === null ? null : dayEnd + 59_000);
    let state: EntryState = "later";
    if (start !== null && until !== null && now >= until) state = "done";
    else if (start !== null && now >= start && entry.startTime) state = "now";
    else if (!nextMarked && start !== null && now < start) { state = "next"; nextMarked = true; }
    return { ...entry, state };
  });
  const days: TimelineDay<T>[] = [];
  for (const entry of marked) {
    const key = dayKey(entry.date);
    const day = days.find((d) => d.key === key) ?? (days.push({ key, entries: [] }), days[days.length - 1]);
    day.entries.push(entry);
  }
  return days;
}

/** The day to open on: today if it has entries, else the next day with entries, else the first. */
export function initialDay(days: TimelineDay[], todayKey: string): string | null {
  return (days.find((d) => d.key === todayKey) ?? days.find((d) => d.key > todayKey) ?? days[0])?.key ?? null;
}

/** "2026-12-25" for `now` on the event's wall clock. */
export function todayIn(now: number, timeZone?: string | null): string {
  for (const zone of [timeZone || "Asia/Kolkata", "Asia/Kolkata"]) {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
    } catch {
      // Unknown timezone: fall back to India.
    }
  }
  return new Date(now).toISOString().slice(0, 10);
}
