import { localDateString } from "@/lib/eventDateFilters";

export interface EventGroup<T> {
  key: string;
  title: string;
  /** One calendar day: the heading shows it, so the cards show the start time. */
  day: string | null;
  events: T[];
}

/** A day gets its own heading from this many events; quieter days share one. */
export const DAY_MIN_EVENTS = 3;
/** A shared heading closes at the end of a month once it holds this many. */
const RUN_MIN_EVENTS = 5;

const text = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });

/** "Saturday, 9 January"; another year says so. */
function dayTitle(day: string, today: string): string {
  const title = `${text(day, { weekday: "long" })}, ${text(day, { day: "numeric", month: "long" })}`;
  return day.slice(0, 4) === today.slice(0, 4) ? title : `${title} ${day.slice(0, 4)}`;
}

/** "11 to 17 January", "28 January to 3 February". */
function rangeTitle(from: string, to: string, today: string): string {
  const first = from.slice(0, 7) === to.slice(0, 7) ? text(from, { day: "numeric" }) : text(from, { day: "numeric", month: "long", ...(from.slice(0, 4) !== to.slice(0, 4) ? { year: "numeric" } : {}) });
  const last = text(to, { day: "numeric", month: "long", ...(to.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
  return `${first} to ${last}`;
}

/**
 * Coming events, soonest first, under day headings. Busy days stand alone; the quiet days between them share a heading,
 * so a list with one event a day does not turn into rows of one card.
 */
export function groupByDay<T extends { startDate: string | null }>(events: T[], now: Date = new Date()): EventGroup<T>[] {
  const today = localDateString(now);
  const running: T[] = [];
  const undated: T[] = [];
  const days = new Map<string, T[]>();
  for (const event of events) {
    const day = event.startDate?.slice(0, 10);
    if (!day) undated.push(event);
    else if (day < today) running.push(event);
    else days.set(day, [...(days.get(day) ?? []), event]);
  }

  const groups: EventGroup<T>[] = [];
  if (running.length > 0) groups.push({ key: "running", title: "On now", day: null, events: running });
  let run: Array<[string, T[]]> = [];
  const closeRun = () => {
    if (run.length === 0) return;
    const [from, to] = [run[0][0], run[run.length - 1][0]];
    groups.push({ key: from, title: from === to ? dayTitle(from, today) : rangeTitle(from, to, today), day: from === to ? from : null, events: run.flatMap(([, list]) => list) });
    run = [];
  };
  for (const [day, list] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    if (list.length >= DAY_MIN_EVENTS) {
      closeRun();
      groups.push({ key: day, title: dayTitle(day, today), day, events: list });
      continue;
    }
    const last = run[run.length - 1]?.[0];
    if (last && last.slice(0, 7) !== day.slice(0, 7) && run.reduce((n, [, held]) => n + held.length, 0) >= RUN_MIN_EVENTS) closeRun();
    run.push([day, list]);
  }
  closeRun();
  if (undated.length > 0) groups.push({ key: "undated", title: "Date to be announced", day: null, events: undated });
  return groups;
}

/** "10:00" as "10:00 am". */
export function startTimeLabel(value: string | null | undefined): string | null {
  const parts = /^(\d{2}):(\d{2})/.exec(value ?? "");
  if (!parts) return null;
  const hour = Number(parts[1]);
  return `${hour % 12 || 12}:${parts[2]} ${hour < 12 ? "am" : "pm"}`;
}
