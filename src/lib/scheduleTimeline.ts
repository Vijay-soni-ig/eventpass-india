// The event schedule as a timeline: entries grouped by day in the organizer's order, each marked done,
// on now, up next or later, judged on the event's own wall clock (see zonedInstant).
//
// Organizers type times freely ("10:00 AM", "18:30", "Morning"), so a time is read when it can be and
// otherwise only shown: an entry without a readable start never gets a live state.
import { zonedInstant } from "@/lib/eventCountdown";

export interface ScheduleEntry {
  id: string; date: string; startTime: string | null; endTime: string | null; title: string; description: string | null;
  /** Sessions only: where it happens and who speaks. */
  room?: string | null; speakers?: Array<{ id: string; name: string }>;
}
export type EntryState = "done" | "now" | "next" | "later";
export interface TimelineDay<T extends ScheduleEntry = ScheduleEntry> { key: string; entries: Array<T & { state: EntryState }> }

const dayKey = (date: string) => date.slice(0, 10);

/** "10:00 AM", "6 pm", "18:30" → "HH:mm"; null for anything else ("Morning"). */
export function parseClock(label: string | null | undefined): string | null {
  const match = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i.exec(label ?? "");
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.toLowerCase();
  if (!match[2] && !meridiem) return null; // a bare "10" is not a time
  if (minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (meridiem === "p" ? 12 : 0);
  } else if (hours > 23) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Groups entries by day (keeping the organizer's order within a day), and marks where `now` falls. */
export function scheduleTimeline<T extends ScheduleEntry>(entries: T[], now: number, timeZone?: string | null): TimelineDay<T>[] {
  const days: Array<{ key: string; entries: T[] }> = [];
  for (const entry of entries) {
    const key = dayKey(entry.date);
    const day = days.find((d) => d.key === key) ?? (days.push({ key, entries: [] }), days[days.length - 1]);
    day.entries.push(entry);
  }
  days.sort((a, b) => a.key.localeCompare(b.key));

  const today = todayIn(now, timeZone);
  let nextMarked = false;
  return days.map((day) => {
    const timed = day.entries.map((entry) => {
      const start = parseClock(entry.startTime);
      const end = parseClock(entry.endTime);
      return { entry, start: start ? zonedInstant(day.key, start, timeZone) : null, end: end ? zonedInstant(day.key, end, timeZone) : null };
    });
    const dayEnd = zonedInstant(day.key, "23:59", timeZone);
    return {
      key: day.key,
      entries: timed.map(({ entry, start, end }, index) => {
        let state: EntryState = "later";
        if (start === null) {
          // No readable start: only a past day says anything about it.
          if (day.key < today) state = "done";
        } else {
          // Without an end an entry lasts until the next timed one starts, or the end of its day.
          const followingStart = timed.slice(index + 1).find((t) => t.start !== null && t.start > start)?.start ?? null;
          const until = end ?? followingStart ?? (dayEnd === null ? null : dayEnd + 59_000);
          if (until !== null && now >= until) state = "done";
          else if (now >= start) state = "now";
          else if (!nextMarked) { state = "next"; nextMarked = true; }
        }
        return { ...entry, state };
      }),
    };
  });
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

/** A published session as the public sessions API returns it. */
export interface ScheduleSession {
  id: string; title: string; description: string | null; date: string; startTime: string; endTime: string; room: string | null;
  speakers: Array<{ participant: { id: string; name: string } }>;
}

/** "14:30" → "2:30 PM", the way organizers write the exhibition's own entries. */
export function clockLabel(time: string): string {
  const [hours, minutes] = time.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return time;
  return `${((hours + 11) % 12) + 1}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

/**
 * One timeline from the exhibition's day entries and the event's sessions. Within a day, entries with a readable
 * start come in time order; entries without one ("Morning") follow, in the organizer's order.
 */
export function mergeSchedule(entries: ScheduleEntry[], sessions: ScheduleSession[]): ScheduleEntry[] {
  const all: ScheduleEntry[] = [
    ...entries,
    ...sessions.map((session) => ({
      id: `session-${session.id}`,
      date: session.date,
      startTime: clockLabel(session.startTime),
      endTime: clockLabel(session.endTime),
      title: session.title,
      description: session.description,
      room: session.room,
      speakers: session.speakers.map((speaker) => ({ id: speaker.participant.id, name: speaker.participant.name })),
    })),
  ];
  const order = (entry: ScheduleEntry) => parseClock(entry.startTime) ?? "99:99";
  return all
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => dayKey(a.entry.date).localeCompare(dayKey(b.entry.date)) || order(a.entry).localeCompare(order(b.entry)) || a.index - b.index)
    .map(({ entry }) => entry);
}
