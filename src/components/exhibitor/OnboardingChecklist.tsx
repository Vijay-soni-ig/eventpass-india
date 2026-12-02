import { Link } from "react-router-dom";
import { ArrowRight, Check, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { hasPendingExhibitorOnboarding } from "@/lib/exhibitorOnboarding";
import type { OnboardingSummary } from "@/hooks/useAuth";

interface OnboardingChecklistProps {
  onboarding: OnboardingSummary | undefined;
}

// The server already computes the exhibitor's setup steps (profile, branding,
// billing, documents, first participation, stall, payment) — this surfaces
// them so a new exhibitor knows what to do next instead of landing on an
// unexplained dashboard.
export function OnboardingChecklist({ onboarding }: OnboardingChecklistProps) {
  if (!hasPendingExhibitorOnboarding(onboarding)) return null;

  const completed = onboarding.steps.filter((step) => step.completed).length;
  const nextKey = onboarding.nextStepKey;

  return (
    <section aria-labelledby="exhibitor-setup-heading" className="bg-card border border-border rounded-lg p-4 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="exhibitor-setup-heading" className="text-sm font-medium">Get started on ExhibitTix</h2>
          <p className="text-xs text-muted-foreground">
            {completed} of {onboarding.steps.length} steps complete
          </p>
        </div>
        <span className="text-sm font-medium text-primary">{onboarding.percent}%</span>
      </div>
      <Progress value={onboarding.percent} aria-label="Setup progress" />

      <ol className="space-y-1.5">
        {onboarding.steps.map((step) => {
          const isNext = step.key === nextKey;
          return (
            <li
              key={step.key}
              className={cn(
                "flex items-center gap-3 rounded-md p-2.5",
                isNext ? "bg-primary/5 border border-primary/20" : "bg-muted/40"
              )}
            >
              {step.completed ? (
                <span className="w-5 h-5 rounded-full bg-success/20 text-success-ink flex items-center justify-center shrink-0">
                  <Check className="w-3 h-3" aria-hidden="true" />
                  <span className="sr-only">Completed</span>
                </span>
              ) : (
                <Circle className="w-5 h-5 text-muted-foreground shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm font-medium", step.completed && "text-muted-foreground")}>
                  {step.title}
                  {!step.required && <span className="ml-2 text-xs font-normal text-muted-foreground">Optional</span>}
                </p>
                {!step.completed && <p className="text-xs text-muted-foreground">{step.description}</p>}
              </div>
              {!step.completed && (
                <Button asChild size="sm" variant={isNext ? "default" : "ghost"} className="h-11 md:h-8 text-xs shrink-0 gap-1">
                  <Link to={step.href}>
                    {isNext ? "Continue" : "Open"} <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </Link>
                </Button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
