import { scheduleTimeline, todayIn, type EntryState, type ScheduleEntry } from "@/lib/scheduleTimeline";

/**
 * What happens on a stage drawn on a hall plan. A stage belongs to a session room by its name: the label on the plan
 * is the room the sessions are in. That survives a republished plan, whose elements get new ids.
 */

/** Rooms are typed by hand, so "Main Stage" and "main-stage " are one; "Room 1.2" and "Room 12" are not. */
function roomKey(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function sameRoom(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = roomKey(a);
  return key !== "" && key === roomKey(b);
}

/** The rooms named in a schedule, each once, by name. */
export function roomsOf(entries: Array<{ room?: string | null }>): string[] {
  const rooms = new Map<string, string>();
  for (const { room } of entries) if (roomKey(room) && !rooms.has(roomKey(room))) rooms.set(roomKey(room), room!.trim());
  return [...rooms.values()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export function entriesIn(entries: ScheduleEntry[], room: string | null | undefined): ScheduleEntry[] {
  return entries.filter((entry) => sameRoom(entry.room, room));
}

type StageEntry = ScheduleEntry & { state: EntryState };
export interface StageProgramme {
  /** On now; more than one when sessions overlap. */
  now: StageEntry[];
  next: StageEntry | null;
  /** After `next`, on the same day. */
  later: StageEntry[];
  /** `next` is on another day than today. */
  nextDay: string | null;
}

/** What is on now and next in one room, on the event's own clock. */
export function stageProgramme(entries: ScheduleEntry[], now: number, timeZone?: string | null): StageProgramme {
  const days = scheduleTimeline(entries, now, timeZone);
  const all = days.flatMap((day) => day.entries.map((entry) => ({ day: day.key, entry })));
  const next = all.find(({ entry }) => entry.state === "next") ?? null;
  return {
    now: all.filter(({ entry }) => entry.state === "now").map(({ entry }) => entry),
    next: next?.entry ?? null,
    later: next ? all.filter(({ day, entry }) => day === next.day && entry.state === "later").map(({ entry }) => entry) : [],
    nextDay: next && next.day !== todayIn(now, timeZone) ? next.day : null,
  };
}
