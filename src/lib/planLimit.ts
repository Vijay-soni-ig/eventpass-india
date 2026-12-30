import type { LimitQuestion } from "@/hooks/organizer/useSubscription";

/** A plan limit stopped something, or someone asked for more of one. PlanLimitWindow listens on the organizer pages. */
export interface PlanLimitEvent extends LimitQuestion {
  /** The error the server gave. Missing when the person opened the window themselves. */
  message?: string;
}

export const PLAN_LIMIT_EVENT = "exhibittix:plan-limit";
const RESOURCES = new Set(["exhibition", "exhibitor", "visitor", "stall", "team_member"]);

/** Show ways to get more of one limit. */
export function openPlanLimit(detail: PlanLimitEvent): void {
  window.dispatchEvent(new CustomEvent<PlanLimitEvent>(PLAN_LIMIT_EVENT, { detail }));
}

/** From a refused request. Without an organizer id it was a visitor or an exhibitor, who are never shown offers. */
export function announcePlanLimit(details: Record<string, unknown>, message: string): void {
  const { organizerId, resource, needed, eventId, needsStalls } = details;
  if (typeof window === "undefined" || typeof organizerId !== "string" || typeof resource !== "string" || !RESOURCES.has(resource)) return;
  openPlanLimit({
    organizerId, resource: resource as LimitQuestion["resource"], message,
    ...(typeof needed === "number" ? { needed } : {}),
    ...(typeof eventId === "string" ? { eventId } : {}),
    ...(needsStalls === true ? { needsStalls: true } : {}),
  });
}
