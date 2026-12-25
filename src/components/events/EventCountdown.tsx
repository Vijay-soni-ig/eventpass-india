import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { eventPhase, startsInLabel } from "@/lib/eventCountdown";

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
    // One line in minutes, so a tick every half minute is enough.
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * "Starts in 55 days" for an upcoming event, as one quiet line. Nothing once it has started (the hero's
 * stage chip says "Happening now") or when no date is known.
 */
export function EventCountdown({ startDate, endDate, startTime, endTime, timezone, className = "" }: EventCountdownProps) {
  const [phaseKind, setPhaseKind] = useState(() => eventPhase({ startDate, endDate, startTime, endTime, timezone }, Date.now()).kind);
  const now = useNow(phaseKind === "upcoming");
  const phase = eventPhase({ startDate, endDate, startTime, endTime, timezone }, now);

  useEffect(() => { setPhaseKind(phase.kind); }, [phase.kind]);

  if (phase.kind !== "upcoming") return null;
  const label = startsInLabel(phase.startsInMs);
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`} role="timer" aria-label={label} data-testid="event-countdown">
      <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />{label}
    </span>
  );
}
