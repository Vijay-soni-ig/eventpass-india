/**
 * The subscription plans as the website and the organizer's plan page show them.
 * Names, prices, limits and words all come from the plan rows a platform admin edits
 * (GET /api/pricing/plans); WRITTEN_PLANS is only what shows when they can't be loaded.
 * What an organizer is charged always comes from the server.
 */

export const PLAN_ORDER = ["free", "events_monthly", "events_yearly", "basic", "starter", "growth", "growth_annual", "enterprise"] as const;
export type PlanCode = (typeof PLAN_ORDER)[number];
export type PlanAudience = "exhibitions" | "events";

/** One plan as the server sends it. */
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
  /** Includes floor plans, stalls and exhibitors. */
  exhibitions: boolean;
  tagline: string | null;
  points: string[];
  support: string | null;
  recommended: boolean;
  /** Monthly AI help. Null: no monthly count. Missing: AI help is not switched on. */
  aiHelp?: { fills: number; questions: number } | null;
}

const plan = (code: PlanCode, name: string, price: number, billingInterval: string, [eventLimit, attendeePerEventLimit, stallLimit, teamMemberLimit]: Array<number | null>, tagline: string, points: string[], support: string, recommended = false): LivePlan => ({
  code, name, price, currency: "INR", billingInterval, eventLimit, attendeePerEventLimit, stallLimit, teamMemberLimit,
  exhibitions: !code.startsWith("events_"), tagline, points, support, recommended,
});

/** The approved price list (13 Dec 2026), the same as the plan rows are created with. */
export const WRITTEN_PLANS: LivePlan[] = [
  plan("free", "Free", 0, "custom", [1, 300, 20, 2], "Try it with one small event", ["Every feature included"], "Help centre"),
  plan("events_monthly", "Events Monthly", 1999, "monthly", [null, 500, 0, 3], "Workshops, classes, meetups and shows", ["Repeat an event on more dates"], "Email", true),
  plan("events_yearly", "Events Yearly", 19999, "yearly", [null, 500, 0, 3], "Events all year, paid once", ["Repeat an event on more dates"], "Email"),
  plan("basic", "Basic", 4999, "custom", [1, 1000, 50, 3], "Small fairs and conferences", ["Everything in Free"], "Email"),
  plan("starter", "Starter", 14999, "custom", [1, 3000, 150, 5], "Regular exhibitions and conferences", ["Everything in Basic"], "Email, reply in 1 working day", true),
  plan("growth", "Growth", 24999, "custom", [1, 10000, 500, 15], "Large trade shows", ["Help with your first floor plan"], "Phone and priority email"),
  plan("growth_annual", "Growth Annual", 149000, "yearly", [12, 10000, 500, 15], "Growth for every event you run in a year", ["Onboarding call for your team"], "Phone and priority email"),
  plan("enterprise", "Enterprise", 0, "custom", [null, null, null, null], "No limits, your own terms and contact person", ["Service-level agreement"], "Your own account manager"),
];

/** Which switch of the Pricing page shows a plan. The big exhibition plans say nothing to someone without stalls. */
const AUDIENCES: Record<PlanCode, PlanAudience[]> = {
  free: ["exhibitions", "events"], events_monthly: ["events"], events_yearly: ["events"], basic: ["exhibitions", "events"], starter: ["exhibitions", "events"],
  growth: ["exhibitions"], growth_annual: ["exhibitions"], enterprise: ["exhibitions", "events"],
};

export const isPlanCode = (code: string): code is PlanCode => (PLAN_ORDER as readonly string[]).includes(code);

/** The plans on sale, smallest first. A plan the server leaves out is switched off, so it is not shown. */
export function plansOnSale(live: { plans: LivePlan[] } | undefined): LivePlan[] {
  const list = live?.plans ?? WRITTEN_PLANS;
  return PLAN_ORDER.flatMap((code) => list.find((p) => p.code === code) ?? []);
}

export function plansFor(audience: PlanAudience, plans: LivePlan[]): LivePlan[] {
  return plans.filter((p) => isPlanCode(p.code) && AUDIENCES[p.code].includes(audience));
}

/** The one plan marked "Recommended" in a list: the plan made for these events first, then any other. */
export function recommendedIn(plans: LivePlan[], audience: PlanAudience): string | null {
  const marked = plans.filter((p) => p.recommended);
  return (marked.find((p) => p.exhibitions === (audience === "exhibitions")) ?? marked[0])?.code ?? null;
}

/** Whole rupees stay whole; Indian digit grouping (₹1,49,000). */
export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** "₹4,999". Enterprise is quoted, so its price is only where it starts. */
export function planPrice(p: Pick<LivePlan, "code" | "price">): string {
  if (p.code === "enterprise") return `From ${formatInr(p.price > 0 ? p.price : 300000)}`;
  return formatInr(p.price);
}

/** What the price is for: "per event", "per month", "per year", or "forever" for Free. */
export function planCadence(p: Pick<LivePlan, "code" | "billingInterval">): string {
  if (p.code === "free") return "forever";
  if (p.billingInterval === "monthly") return "per month";
  return p.billingInterval === "yearly" || p.code === "enterprise" ? "per year" : "per event";
}

const count = (n: number) => n.toLocaleString("en-IN");
const some = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

type Limits = Pick<LivePlan, "code" | "billingInterval" | "eventLimit" | "attendeePerEventLimit" | "stallLimit" | "teamMemberLimit">;

/** ["1 event", "1,000 attendees", "50 stalls", "3 team seats"], from the plan's real limits. */
export function planLimits(p: Limits): string[] {
  const each = p.eventLimit === 1 ? "" : " each";
  return [
    p.eventLimit === null ? "Unlimited events" : p.code === "free" ? some(p.eventLimit, "live event") : p.billingInterval === "yearly" ? `${some(p.eventLimit, "event")} a year` : some(p.eventLimit, "event"),
    p.attendeePerEventLimit === null ? "Unlimited attendees" : `${some(p.attendeePerEventLimit, "attendee")}${each}`,
    ...(p.stallLimit === null ? ["Unlimited stalls"] : p.stallLimit > 0 ? [some(p.stallLimit, "stall")] : []),
    p.teamMemberLimit === null ? "Unlimited team seats" : some(p.teamMemberLimit, "team seat"),
  ];
}

/** "1 event · 1,000 attendees · 50 stalls · 3 team seats" */
export const limitsText = (p: Limits): string => planLimits(p).join(" · ");
