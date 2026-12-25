import { useEffect, useState } from "react";
import { Radio } from "lucide-react";
import { initialDay, scheduleTimeline, todayIn, type EntryState, type ScheduleEntry } from "@/lib/scheduleTimeline";

function formatDay(dateString: string) {
  const d = new Date(`${dateString}T00:00:00Z`);
  return {
    weekday: d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" }),
    day: d.toLocaleDateString("en-IN", { day: "numeric", timeZone: "UTC" }),
    month: d.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }),
  };
}

/** "10:00 AM", from the organizer's "HH:mm". */
function clock(time: string) {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

const TAG: Record<EntryState, string | null> = { done: "Done", now: "On now", next: "Up next", later: null };

/** The current minute, ticking only while it matters. */
function useMinute(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

// Organizer-entered schedule (ExhibitionSchedule), optional and never fabricated: with none, this renders
// nothing. A timeline per day: what is done, what is on now and what is up next, on the event's own clock.
export function EventScheduleSection({ schedule, timezone }: { schedule: ScheduleEntry[] | undefined; timezone?: string | null }) {
  const items = schedule ?? [];
  const today = todayIn(Date.now(), timezone);
  const isToday = items.some((item) => item.date.slice(0, 10) === today);
  const now = useMinute(isToday);
  const days = scheduleTimeline(items, now, timezone);
  const [selectedKey, setSelectedKey] = useState<string | null>(() => initialDay(days, today));
  if (days.length === 0) return null;

  const selected = days.find((day) => day.key === selectedKey) ?? days[0];
  const selectedLabel = formatDay(selected.key);

  return (
    <div>
      <h2 className="font-display text-xl font-semibold mb-4">Dates &amp; schedule</h2>
      {days.length > 1 && (
        <div className="mb-5 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Schedule by day">
          {days.map((day) => {
            const { weekday, day: date, month } = formatDay(day.key);
            const isSelected = day.key === selected.key;
            return (
              <button
                key={day.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedKey(day.key)}
                className={`shrink-0 min-w-16 rounded-xl border px-3 py-2 text-center transition-colors ${
                  isSelected ? "border-primary bg-primary/10 text-primary" : "border-border hover:border-primary/40"
                }`}
              >
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{day.key === today ? "Today" : weekday}</p>
                <p className="font-semibold text-sm">{date} {month}</p>
              </button>
            );
          })}
        </div>
      )}

      <ol aria-label={`Schedule for ${selectedLabel.day} ${selectedLabel.month}`}>
        {selected.entries.map((entry, index) => {
          const last = index === selected.entries.length - 1;
          return (
            <li key={entry.id} className={`flex gap-4 ${entry.state === "done" ? "opacity-60" : ""}`} aria-current={entry.state === "now" ? "time" : undefined}>
              <div className="flex flex-col items-center" aria-hidden="true">
                <span className={`mt-5 h-3 w-3 shrink-0 rounded-full ${entry.state === "now" ? "bg-primary ring-4 ring-primary/20" : entry.state === "done" ? "bg-muted-foreground" : "border-2 border-border bg-card"}`} />
                {!last && <span className="w-0.5 flex-1 bg-border" />}
              </div>
              <div className={`mb-3 min-w-0 flex-1 rounded-xl border p-4 ${entry.state === "now" ? "border-primary ring-2 ring-primary/20" : "border-border bg-card"}`}>
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                  <div className="min-w-0">
                    {entry.startTime && <p className="text-sm text-muted-foreground">{clock(entry.startTime)}{entry.endTime ? ` – ${clock(entry.endTime)}` : ""}</p>}
                    <p className="font-semibold">{entry.title}</p>
                  </div>
                  {TAG[entry.state] && (
                    <span className={`inline-flex items-center gap-1 text-xs font-medium ${entry.state === "now" ? "text-primary" : entry.state === "next" ? "text-foreground" : "text-muted-foreground"}`}>
                      {entry.state === "now" && <Radio className="h-3.5 w-3.5" aria-hidden="true" />}{TAG[entry.state]}
                    </span>
                  )}
                </div>
                {entry.description && <p className="mt-1 text-sm text-muted-foreground">{entry.description}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
