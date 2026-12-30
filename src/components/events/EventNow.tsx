import { useMinute } from "@/hooks/useMinute";
import { scheduleTimeline, todayIn, type ScheduleEntry } from "@/lib/scheduleTimeline";

const where = (entry: ScheduleEntry) => (entry.room ? `, ${entry.room}` : "");

/** While the event is on: what is happening this minute and what comes next today. Renders nothing without either. */
export function EventNow({ schedule, timezone }: { schedule: ScheduleEntry[]; timezone?: string | null }) {
  const now = useMinute(schedule.length > 0);
  const today = todayIn(now, timezone);
  const entries = scheduleTimeline(schedule, now, timezone).find((day) => day.key === today)?.entries ?? [];
  const on = entries.filter((entry) => entry.state === "now");
  const next = entries.find((entry) => entry.state === "next");
  if (on.length === 0 && !next) return null;
  return (
    <dl className="mt-3 space-y-1 text-sm" data-testid="event-now">
      {on.length > 0 && <div className="flex gap-2"><dt className="shrink-0 font-medium">Now</dt><dd className="min-w-0 break-words">{on.map((entry) => `${entry.title}${where(entry)}`).join("; ")}</dd></div>}
      {next && <div className="flex gap-2"><dt className="shrink-0 font-medium">Next</dt><dd className="min-w-0 break-words">{next.startTime}: {next.title}{where(next)}</dd></div>}
    </dl>
  );
}
