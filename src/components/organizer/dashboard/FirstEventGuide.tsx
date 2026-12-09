import { Link } from "react-router-dom";
import { CheckCircle2, ChevronRight, Circle } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import type { GuideStep } from "@/lib/firstEventGuide";

/**
 * Shown on the organizer dashboard until the first event is published: what is done, and the
 * one next thing to do. It takes the place of "Needs attention" and the empty charts, which
 * have nothing to say to an organizer with no events yet.
 */
export function FirstEventGuide({ steps }: { steps: GuideStep[] }) {
  const done = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done && !step.optional) ?? steps.find((step) => !step.done);
  const percent = Math.round((done / steps.length) * 100);

  return (
    <section aria-labelledby="first-event-guide-heading" className="rounded-xl border border-primary/20 bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="first-event-guide-heading" className="text-base font-semibold">Get your first event live</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">A few steps from here to a page visitors can book from.</p>
        </div>
        <span className="shrink-0 text-sm font-medium">{done} of {steps.length} done</span>
      </div>
      <Progress className="mt-4" value={percent} aria-label={`${done} of ${steps.length} steps done`} />
      <ol className="mt-4 divide-y divide-border rounded-lg border border-border">
        {steps.map((step) => {
          const isNext = step === next;
          return (
            <li key={step.key} className={`flex items-center gap-3 px-3 py-3 ${isNext ? "bg-primary/5" : ""}`} aria-current={isNext ? "step" : undefined}>
              {step.done
                ? <CheckCircle2 className="h-5 w-5 shrink-0 text-success-ink" aria-hidden="true" />
                : <Circle className={`h-5 w-5 shrink-0 ${isNext ? "text-primary" : "text-muted-foreground"}`} aria-hidden="true" />}
              <div className="min-w-0 flex-1">
                <p className={`text-sm ${step.done ? "text-muted-foreground" : "font-medium"}`}>
                  {step.title}
                  {step.optional && <span className="ml-2 text-xs font-normal text-muted-foreground">Optional</span>}
                  <span className="sr-only">{step.done ? ", done" : isNext ? ", next step" : ""}</span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">{step.description}</p>
              </div>
              <Link
                to={step.to}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isNext ? "bg-primary text-primary-foreground hover:bg-primary/90" : "text-primary hover:bg-primary/10"}`}
                aria-label={`${step.action}: ${step.title}`}
              >
                {step.action}
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
