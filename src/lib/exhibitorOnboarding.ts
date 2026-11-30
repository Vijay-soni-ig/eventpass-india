import type { OnboardingSummary } from "@/hooks/useAuth";

/** True when there is an exhibitor checklist with something still to do. */
export function hasPendingExhibitorOnboarding(onboarding: OnboardingSummary | undefined): onboarding is OnboardingSummary {
  return !!onboarding && onboarding.role === "exhibitor" && onboarding.steps.some((step) => !step.completed);
}
