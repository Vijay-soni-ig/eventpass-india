import { ADD_ONS, planInfo, type CataloguePlanInfo } from "@/lib/planCatalogue";
import type { LiveCommission } from "@/lib/commission";

/**
 * What the server says each plan costs and allows right now (GET /api/pricing/plans).
 * These are the same rows every purchase is charged from, so a platform admin's edit
 * shows everywhere. planCatalogue.ts keeps only the wording (descriptions, feature
 * bullets) and is the fallback when this can't be loaded.
 */
export interface LivePlan {
  code: string;
  name: string;
  price: number;
  currency: string;
  billingInterval: string;
  eventLimit: number | null;
  attendeePerEventLimit: number | null;
  stallLimit: number | null;
  teamMemberLimit: number | null;
}

export interface LiveAddOnRate {
  planCode: string;
  kind: "ATTENDEES" | "STALLS" | "SEAT" | "ANNUAL_EVENT";
  packSize: number;
  price: number;
  maxTotal: number | null;
  maxPacks: number | null;
}

/** The launch offers in force. Null: that offer is off. */
export interface LiveLaunchOffers {
  founding: { slotLimit: number; discountPercent: number; discountMonths: number; firstGrowthFree: boolean } | null;
  annual: { price: number; deadline: string } | null;
}

export interface LivePlansResponse {
  plans: LivePlan[];
  addOnRates: LiveAddOnRate[];
  launchOffers?: LiveLaunchOffers;
  /** What ExhibitTix takes on paid orders. Null: nothing (0% commission). */
  commission?: LiveCommission | null;
}

/** The offers as first decided, shown until the live ones load or if they can't. */
export const WRITTEN_LAUNCH_OFFERS: LiveLaunchOffers = {
  founding: { slotLimit: 50, discountPercent: 50, discountMonths: 24, firstGrowthFree: true },
  annual: { price: 99000, deadline: "2027-03-31T18:29:59.999Z" },
};

/** "31 March 2027", in India time. */
export function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** The founding sentence, e.g. "The first 50 founding organizers get their first Growth event free and 50% off Basic, Starter and Growth for 24 months." Null when the offer is off. */
export function foundingOfferText(offers: LiveLaunchOffers | undefined, noun = "founding organizers"): string | null {
  const founding = (offers ?? WRITTEN_LAUNCH_OFFERS).founding;
  if (!founding) return null;
  const discount = `${founding.discountPercent}% off Basic, Starter and Growth for ${founding.discountMonths} months`;
  return `The first ${founding.slotLimit} ${noun} get ${founding.firstGrowthFree ? `their first Growth event free and ${discount}` : discount}.`;
}

/** The annual launch sentence, e.g. "Growth Annual is ₹99,000 for the first year if paid before 31 March 2027." Null when off. */
export function annualOfferText(offers: LiveLaunchOffers | undefined): string | null {
  const annual = (offers ?? WRITTEN_LAUNCH_OFFERS).annual;
  return annual ? `Growth Annual is ${formatInr(annual.price)} for the first year if paid before ${formatDeadline(annual.deadline)}.` : null;
}

/** Whole rupees stay whole; Indian digit grouping (₹1,49,000). */
export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

const count = (n: number) => n.toLocaleString("en-IN");

/** "1 event · 1,000 attendees · 50 stalls · 3 team seats", built from the plan's real limits. */
export function limitsText(info: Pick<CataloguePlanInfo, "code" | "cadence">, live: LivePlan): string {
  const parts: string[] = [];
  // A per-event plan is sold for one event, so it reads "1 event" whatever its event count allows.
  if (info.cadence === "per event") parts.push(info.code === "free" ? "1 live event" : "1 event");
  else if (live.eventLimit === null) parts.push("Unlimited events");
  else if (live.eventLimit === 1) parts.push(info.code === "free" ? "1 live event" : "1 event");
  else parts.push(info.cadence.includes("year") ? `Up to ${live.eventLimit} events a year` : `Up to ${live.eventLimit} events`);

  if (live.attendeePerEventLimit === null) parts.push("Unlimited attendees");
  else parts.push(`${count(live.attendeePerEventLimit)} attendees${live.eventLimit === 1 || info.cadence === "per event" ? "" : " each"}`);

  if (live.stallLimit === null) parts.push("Unlimited stalls");
  else if (live.stallLimit > 0) parts.push(`${count(live.stallLimit)} stalls`);

  parts.push(live.teamMemberLimit === null ? "Unlimited team seats" : `${count(live.teamMemberLimit)} team seats`);
  return parts.join(" · ");
}

/** The catalogue with live prices and limits laid over it. Enterprise (quoted, "From ₹…") and any plan the server doesn't list stay as written. */
export function withLivePlans(catalogue: CataloguePlanInfo[], live: LivePlansResponse | undefined): CataloguePlanInfo[] {
  if (!live) return catalogue;
  return catalogue.map((info) => {
    const plan = info.code === "enterprise" ? undefined : live.plans.find((p) => p.code === info.code);
    return plan ? { ...info, price: formatInr(plan.price), limits: limitsText(info, plan) } : info;
  });
}

const KIND_TITLE: Record<LiveAddOnRate["kind"], string> = {
  ATTENDEES: "Extra attendees",
  STALLS: "Extra stalls",
  SEAT: "Extra team seat",
  ANNUAL_EVENT: "Extra event on Growth Annual",
};

function rateText(rate: LiveAddOnRate): string {
  if (rate.kind === "SEAT" || rate.kind === "ANNUAL_EVENT") {
    return rate.packSize === 1 ? `${formatInr(rate.price)} each` : `+${count(rate.packSize)} for ${formatInr(rate.price)}`;
  }
  const suffix = rate.maxPacks === 1 ? " (once)" : rate.maxTotal ? ` (up to ${count(rate.maxTotal)})` : "";
  return `+${count(rate.packSize)} for ${formatInr(rate.price)}${suffix}`;
}

/** The add-on price table, from the live rates. Falls back to the written list when none are available. */
export function addOnsFromRates(live: LivePlansResponse | undefined): typeof ADD_ONS {
  if (!live || live.addOnRates.length === 0) return ADD_ONS;
  const order = (code: string) => {
    const i = ["free", "events_monthly", "events_yearly", "basic", "starter", "growth", "growth_annual"].indexOf(code);
    return i === -1 ? 99 : i;
  };
  const nameOf = (code: string) => live.plans.find((p) => p.code === code)?.name ?? planInfo(code)?.name ?? code;
  const groups: typeof ADD_ONS = [];
  for (const kind of Object.keys(KIND_TITLE) as LiveAddOnRate["kind"][]) {
    const rates = live.addOnRates.filter((r) => r.kind === kind).sort((a, b) => order(a.planCode) - order(b.planCode));
    if (rates.length === 0) continue;
    if (kind === "ANNUAL_EVENT") {
      const limit = live.plans.find((p) => p.code === "growth_annual")?.eventLimit ?? 12;
      groups.push({ name: KIND_TITLE[kind], prices: [[`Event ${limit + 1} onward`, rateText(rates[0])]] });
      continue;
    }
    // Plans with the same offer share a line: "Events plans", or "Any plan" when every plan matches.
    const byText = new Map<string, string[]>();
    for (const rate of rates) byText.set(rateText(rate), [...(byText.get(rateText(rate)) ?? []), rate.planCode]);
    const allPlans = new Set(live.plans.map((p) => p.code).filter((c) => c !== "enterprise"));
    const prices: Array<[string, string]> = [];
    for (const [text, codes] of byText) {
      const label =
        codes.length >= allPlans.size && [...allPlans].every((c) => codes.includes(c))
          ? "Any plan"
          : codes.length === 2 && codes.includes("events_monthly") && codes.includes("events_yearly")
            ? "Events plans"
            : codes.map(nameOf).join(", ");
      prices.push([label, text]);
    }
    groups.push({ name: KIND_TITLE[kind], prices });
  }
  return groups;
}
