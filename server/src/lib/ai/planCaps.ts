/**
 * How many times an organizer may use each AI help in one month, by plan. AI help is part of every plan and is not sold
 * separately; these numbers only stop one account from using a large share of the monthly AI limit. A plan that is not
 * listed here (Enterprise, a custom plan) has no monthly count, only the daily limit and the platform's monthly limit.
 */
export const AI_PLAN_CAPS: Record<string, { expo_draft: number; ask_event: number }> = {
  "plan-free": { expo_draft: 3, ask_event: 20 },
  "plan-basic": { expo_draft: 10, ask_event: 100 },
  "plan-starter": { expo_draft: 10, ask_event: 100 },
  "plan-events-monthly": { expo_draft: 10, ask_event: 100 },
  "plan-growth": { expo_draft: 30, ask_event: 500 },
  "plan-growth-annual": { expo_draft: 30, ask_event: 500 },
  "plan-events-yearly": { expo_draft: 30, ask_event: 500 },
};

export function aiPlanCap(planId: string, feature: string): number | null {
  const caps = AI_PLAN_CAPS[planId];
  if (!caps || !(feature in caps)) return null;
  return caps[feature as keyof typeof caps];
}
