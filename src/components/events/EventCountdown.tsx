import { useEffect, useState } from "react";
import { Clock, Radio } from "lucide-react";
import { eventPhase, splitCountdown } from "@/lib/eventCountdown";

type EventCountdownProps = {
  startDate?: string | null;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  timezone?: string | null;
  className?: string;
};

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

const plural = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;

/**
 * "Starts in 3 days 4 hours 12 minutes 09 seconds" for an upcoming event, a "Happening now"
 * pill while it runs, and nothing once it has ended or when no date is known.
 */
export function EventCountdown({ startDate, endDate, startTime, endTime, timezone, className = "" }: EventCountdownProps) {
  const [phaseKind, setPhaseKind] = useState(() => eventPhase({ startDate, endDate, startTime, endTime, timezone }, Date.now()).kind);
  const now = useNow(phaseKind === "upcoming");
  const phase = eventPhase({ startDate, endDate, startTime, endTime, timezone }, now);

  // Re-evaluate once the tick starts or stops mattering (e.g. the countdown reaches zero).
  useEffect(() => { setPhaseKind(phase.kind); }, [phase.kind]);

  if (phase.kind === "live") {
    return (
      <p className={`inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary ${className}`} data-testid="event-live-now">
        <Radio className="h-4 w-4" aria-hidden="true" /> Happening now
      </p>
    );
  }
  if (phase.kind !== "upcoming") return null;

  const { days, hours, minutes, seconds } = splitCountdown(phase.startsInMs);
  const tiles = [
    { value: days, label: "Days" },
    { value: hours, label: "Hours" },
    { value: minutes, label: "Minutes" },
    { value: seconds, label: "Seconds" },
  ];
  // The spoken label changes once a minute so screen readers are not interrupted every second.
  const spoken = `Starts in ${plural(days, "day")}, ${plural(hours, "hour")} and ${plural(minutes, "minute")}`;

  return (
    <div className={`rounded-xl border bg-primary/5 p-4 ${className}`} role="timer" aria-label={spoken} data-testid="event-countdown">
      <p className="flex items-center gap-2 text-sm font-medium text-primary"><Clock className="h-4 w-4" aria-hidden="true" /> Starts in</p>
      <div className="mt-3 grid grid-cols-4 gap-2 text-center" aria-hidden="true">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg bg-card px-2 py-3 shadow-sm">
            <p className="font-display text-2xl font-semibold tabular-nums sm:text-3xl">{String(tile.value).padStart(2, "0")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{tile.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
