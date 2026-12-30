import { isPlanCode, type PlanCode } from "@/lib/planCatalogue";

/**
 * The plan picked on the website, remembered while a new organizer signs up and sets up their page, so they land on
 * "Plan & billing" with it ready instead of having to find it again.
 */
const KEY = "exhibittix_chosen_plan";

export const planPagePath = (code: string) => `/organizer/plan?choose=${encodeURIComponent(code)}`;

export function rememberChosenPlan(code: PlanCode): void {
  try {
    if (code === "free") sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, code);
  } catch {
    // Storage is off: they choose again on the plan page.
  }
}

/** The remembered plan. It stays until the plan page has shown it (forgetChosenPlan). */
export function chosenPlan(): PlanCode | null {
  try {
    const code = sessionStorage.getItem(KEY);
    return code && isPlanCode(code) ? code : null;
  } catch {
    return null;
  }
}

export const forgetChosenPlan = () => rememberChosenPlan("free");
