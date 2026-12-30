import type { CataloguePlan, CataloguePlanPatch } from "@/hooks/platform/usePlatformAdmin";
import { formatInr, type LivePlan } from "@/lib/planCatalogue";

export const LIMITS = [
  { key: "eventLimit", label: "Events" },
  { key: "attendeePerEventLimit", label: "Attendees per event" },
  { key: "stallLimit", label: "Stalls" },
  { key: "exhibitorLimit", label: "Exhibitors" },
  { key: "teamMemberLimit", label: "Team seats" },
  { key: "visitorLimit", label: "Attendees, all events" },
] as const;

export const limitText = (n: number | null) => (n === null ? "Unlimited" : n.toLocaleString("en-IN"));

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Only what differs from the saved plan, and one plain sentence for each change. */
export function planChanges(plan: CataloguePlan, next: CataloguePlanPatch, recommendedNow: string | null): { patch: CataloguePlanPatch; sentences: string[] } {
  const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => !same(plan[key as keyof CataloguePlan], value))) as CataloguePlanPatch;
  const sentences: string[] = [];
  if (patch.price !== undefined) {
    sentences.push(`Price goes from ${formatInr(plan.price)} to ${formatInr(patch.price)}. New purchases only. Organizers who already paid keep what they bought.`);
  }
  const limits = LIMITS.filter((l) => l.key in patch);
  for (const l of limits) sentences.push(`${l.label} go from ${limitText(plan[l.key])} to ${limitText(patch[l.key] ?? null)}.`);
  if (limits.length > 0 && plan.subscriberCount > 0) {
    sentences.push(`${plan.subscriberCount === 1 ? "1 organizer on this plan gets" : `${plan.subscriberCount.toLocaleString("en-IN")} organizers on this plan get`} the new limits straight away. Nothing they already have is removed.`);
  }
  if (patch.name !== undefined) sentences.push(`The name changes from “${plan.name}” to “${patch.name}” everywhere.`);
  if (patch.websiteTagline !== undefined || patch.websitePoints !== undefined || patch.websiteSupport !== undefined) sentences.push("The text on the website changes.");
  if (patch.recommended === true) sentences.push(`This becomes the recommended plan${recommendedNow ? ` instead of ${recommendedNow}` : ""}.`);
  if (patch.recommended === false) sentences.push("This is no longer the recommended plan.");
  return { patch, sentences };
}

/** The plan as the website would show it with these changes. */
export function previewPlan(plan: CataloguePlan, next: CataloguePlanPatch = {}): LivePlan {
  const p = { ...plan, ...next };
  return {
    code: p.code, name: p.name, price: Number.isFinite(p.price) ? p.price : 0, currency: p.currency, billingInterval: p.billingInterval,
    eventLimit: p.eventLimit, attendeePerEventLimit: p.attendeePerEventLimit, stallLimit: p.stallLimit, teamMemberLimit: p.teamMemberLimit,
    exhibitions: p.exhibitions, tagline: p.websiteTagline, points: p.websitePoints, support: p.websiteSupport, recommended: p.recommended,
  };
}
