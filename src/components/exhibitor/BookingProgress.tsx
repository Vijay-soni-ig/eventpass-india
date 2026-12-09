import { Check } from "lucide-react";
import type { ParticipationStatus } from "@/hooks/exhibitor/useParticipations";
import { BOOKING_STEPS as STEPS, bookingStepIndex } from "@/lib/bookingProgress";

/**
 * The five steps of an exhibition booking, so an exhibitor can see at a glance what is done
 * and what comes next. Rejected and cancelled bookings show no tracker.
 */
export function BookingProgress({ status }: { status: ParticipationStatus }) {
  const current = bookingStepIndex(status);
  if (current === null) return null;
  const complete = status === "confirmed";
  return (
    <ol className="flex items-start gap-1" aria-label="Booking progress">
      {STEPS.map((label, i) => {
        const done = i < current || complete;
        const active = i === current && !complete;
        return (
          <li key={label} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center" aria-current={active ? "step" : undefined}>
            <div className="flex w-full items-center">
              <span className={`h-px flex-1 ${i === 0 ? "invisible" : done || active ? "bg-primary" : "bg-border"}`} aria-hidden="true" />
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-primary text-on-brand" : active ? "border-2 border-primary text-primary" : "border border-border text-muted-foreground"}`}
                aria-hidden="true"
              >
                {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <span className={`h-px flex-1 ${i === STEPS.length - 1 ? "invisible" : done ? "bg-primary" : "bg-border"}`} aria-hidden="true" />
            </div>
            <span className={`text-xs leading-tight ${active ? "font-medium text-foreground" : "text-muted-foreground"}`}>
              {label}
              <span className="sr-only">{done ? ", done" : active ? ", current step" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
