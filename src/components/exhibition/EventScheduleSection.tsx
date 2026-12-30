import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReadMore } from "@/components/ui/read-more";
import { useMinute } from "@/hooks/useMinute";
import { initialDay, scheduleTimeline, todayIn, type EntryState, type ScheduleEntry } from "@/lib/scheduleTimeline";

function formatDay(dateString: string) {
  const d = new Date(`${dateString}T00:00:00Z`);
  return {
    weekday: d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" }),
    day: d.toLocaleDateString("en-IN", { day: "numeric", timeZone: "UTC" }),
    month: d.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }),
  };
}

/** Entries of a day shown before "Show all". */
const FIRST = 8;

const TAG: Record<EntryState, string | null> = { done: "Done", now: "Happening now", next: "Up next", later: null };

// Organizer-entered schedule (an exhibition's day entries merged with the event's published sessions, see
// mergeSchedule), optional and never fabricated: with none, this renders
// nothing. One row per entry, a day at a time; on the day itself each says if it is done, on now or up next, on the
// event's own clock.
export function EventScheduleSection({ schedule, timezone, eventId }: { schedule: ScheduleEntry[] | undefined; timezone?: string | null; eventId?: string }) {
  const items = schedule ?? [];
  const today = todayIn(Date.now(), timezone);
  const isToday = items.some((item) => item.date.slice(0, 10) === today);
  const now = useMinute(isToday);
  const days = scheduleTimeline(items, now, timezone);
  const [selectedKey, setSelectedKey] = useState<string | null>(() => initialDay(days, today));
  const [allOf, setAllOf] = useState<string | null>(null);
  if (days.length === 0) return null;

  const selected = days.find((day) => day.key === selectedKey) ?? days[0];
  const selectedLabel = formatDay(selected.key);
  const long = selected.entries.length > FIRST;
  const all = !long || allOf === selected.key;
  // On the day itself a long programme opens at what is on now, not at the morning.
  const current = selected.key === today ? selected.entries.findIndex((entry) => entry.state !== "done") : 0;
  const from = Math.max(0, Math.min(current === -1 ? selected.entries.length : current, selected.entries.length - FIRST));
  const shown = all ? selected.entries : selected.entries.slice(from, from + FIRST);

  return (
    <div>
      <h2 className="font-display text-xl font-semibold mb-4">Schedule</h2>
      {days.length === 1 && <p className="-mt-2 mb-3 text-sm text-muted-foreground">{selectedLabel.weekday}, {selectedLabel.day} {selectedLabel.month}</p>}
      {days.length > 1 && (
        <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Schedule by day">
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
                <p className="text-xs text-muted-foreground">{day.key === today ? "Today" : weekday}</p>
                <p className="font-semibold text-sm">{date} {month}</p>
              </button>
            );
          })}
        </div>
      )}

      <ol className="divide-y" aria-label={`Schedule for ${selectedLabel.day} ${selectedLabel.month}`}>
        {shown.map((entry) => {
          // "Up next" only means something on the day itself.
          const tag = entry.state === "next" && selected.key !== today ? null : TAG[entry.state];
          const time = [entry.startTime, entry.endTime].filter(Boolean).join(" – ");
          return (
            <li key={entry.id} className="space-y-0.5 py-4 first:pt-2 last:pb-0" aria-current={entry.state === "now" ? "time" : undefined}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="min-w-0 break-words font-semibold">{entry.title}</p>
                {tag && (
                  <span className={`inline-flex items-center gap-1 text-xs font-medium ${entry.state === "now" ? "text-primary" : entry.state === "next" ? "text-foreground" : "text-muted-foreground"}`}>
                    {entry.state === "now" && <Radio className="h-3.5 w-3.5" aria-hidden="true" />}{tag}
                  </span>
                )}
              </div>
              {(time || entry.room || (entry.speakers?.length ?? 0) > 0) && (
                <p className="break-words text-sm text-muted-foreground">
                  {[time, entry.room].filter(Boolean).join(" · ")}
                  {(entry.speakers ?? []).map((speaker, i) => (
                    <Fragment key={speaker.id}>
                      {i > 0 ? ", " : time || entry.room ? " · " : ""}
                      {eventId ? <Link to={`/event/${eventId}/participants/${speaker.id}`} className="text-primary hover:underline">{speaker.name}</Link> : speaker.name}
                    </Fragment>
                  ))}
                </p>
              )}
              {entry.description && <ReadMore text={entry.description} about={entry.title} className="pt-1 text-sm text-muted-foreground" clampClassName="line-clamp-2" />}
            </li>
          );
        })}
      </ol>
      {long && <Button type="button" variant="outline" className="mt-4" aria-expanded={all} onClick={() => setAllOf(all ? null : selected.key)}>{all ? "Show fewer" : `Show all ${selected.entries.length} for this day`}</Button>}
    </div>
  );
}
