/**
 * The public plan list (pricing v2, approved 13 Dec 2026). The Pricing page
 * and the in-app plan purchase panel both read it, so the two never disagree.
 * What an organizer is actually charged always comes from the server (the
 * plan rows and launch offers); these are the advertised list prices.
 *
 * ExhibitTix takes 0% commission on tickets and stalls on every plan.
 */

export type PlanCode = "free" | "events_monthly" | "events_yearly" | "basic" | "starter" | "growth" | "growth_annual" | "enterprise";
export type PlanAudience = "exhibitions" | "events";
export type PlanSize = "Small" | "Medium" | "Large";

export interface CataloguePlanInfo {
  code: PlanCode;
  name: string;
  size: PlanSize;
  /** Who it is for, in a few words. */
  eyebrow: string;
  price: string;
  cadence: string;
  description: string;
  /** Short limits line, e.g. "1,000 attendees · 50 stalls · 3 team seats". */
  limits: string;
  /** Which switch on the Pricing page shows this plan first. A plan can suit both. */
  audiences: PlanAudience[];
  /** Includes floor plans, stalls and exhibitors. */
  exhibitions: boolean;
  features: string[];
  featured?: PlanAudience;
}

export const PLAN_CATALOGUE: CataloguePlanInfo[] = [
  {
    code: "free",
    name: "Free",
    size: "Small",
    eyebrow: "Trying it out, small meetups",
    price: "₹0",
    cadence: "forever",
    description: "Run one small event end to end, with every feature switched on.",
    limits: "1 live event · 300 attendees · 20 stalls · 2 team seats",
    audiences: ["exhibitions", "events"],
    exhibitions: true,
    features: ["Event page, paid and free tickets", "Floor plan and stall booking", "QR check-in and lead capture", "Your own Razorpay or direct UPI"],
  },
  {
    code: "events_monthly",
    name: "Events Monthly",
    size: "Small",
    eyebrow: "Workshops, classes, meetups, shows",
    price: "₹1,999",
    cadence: "per month",
    description: "For organizers who run events often. As many events as you like, one monthly price.",
    limits: "Unlimited events · 500 attendees each · 3 team seats",
    audiences: ["events"],
    exhibitions: false,
    featured: "events",
    features: ["Everything for ticketed events", "QR check-in, promo codes, sales by source", "Repeat an event on more dates", "Email support", "No stalls or floor plan"],
  },
  {
    code: "events_yearly",
    name: "Events Yearly",
    size: "Small",
    eyebrow: "Events all year, paid once",
    price: "₹19,999",
    cadence: "per year",
    description: "Events Monthly for a whole year. Two months free.",
    limits: "Unlimited events · 500 attendees each · 3 team seats",
    audiences: ["events"],
    exhibitions: false,
    features: ["Everything in Events Monthly", "2 months free compared with monthly"],
  },
  {
    code: "basic",
    name: "Basic",
    size: "Small",
    eyebrow: "Small fairs, local expos",
    price: "₹4,999",
    cadence: "per event",
    description: "For a local fair, a small expo or a conference of up to 1,000 people.",
    limits: "1 event · 1,000 attendees · 50 stalls · 3 team seats",
    audiences: ["exhibitions", "events"],
    exhibitions: true,
    features: ["Everything in Free, with bigger limits", "Conferences and seminars too", "Email support"],
  },
  {
    code: "starter",
    name: "Starter",
    size: "Medium",
    eyebrow: "Regular exhibitions and conferences",
    price: "₹14,999",
    cadence: "per event",
    description: "For regular exhibitions and conferences of a few thousand people.",
    limits: "1 event · 3,000 attendees · 150 stalls · 5 team seats",
    audiences: ["exhibitions", "events"],
    exhibitions: true,
    features: ["Everything in Basic", "Higher limits for bigger events", "Email support, reply within 1 business day"],
  },
  {
    code: "growth",
    name: "Growth",
    size: "Medium",
    eyebrow: "Large trade shows",
    price: "₹24,999",
    cadence: "per event",
    description: "For large trade shows with hundreds of exhibitors.",
    limits: "1 event · 10,000 attendees · 500 stalls · 15 team seats",
    audiences: ["exhibitions"],
    exhibitions: true,
    featured: "exhibitions",
    features: ["Everything in Starter", "Priority email and phone support", "Help setting up your first floor plan"],
  },
  {
    code: "growth_annual",
    name: "Growth Annual",
    size: "Large",
    eyebrow: "Full event calendars",
    price: "₹1,49,000",
    cadence: "per year",
    description: "Growth for every event you run in a year, at one price.",
    limits: "Up to 12 events a year · Growth limits for each",
    audiences: ["exhibitions"],
    exhibitions: true,
    features: ["Everything in Growth", "Onboarding call for your team", "Cheaper than Growth from the 6th event"],
  },
  {
    code: "enterprise",
    name: "Enterprise",
    size: "Large",
    eyebrow: "Associations, venues, groups",
    price: "From ₹3,00,000",
    cadence: "per year",
    description: "Unlimited events and volume, with terms built around your business.",
    limits: "Unlimited events, attendees, stalls and seats",
    audiences: ["exhibitions", "events"],
    exhibitions: true,
    features: ["Everything in Growth Annual", "Named account manager", "Service-level agreement"],
  },
];

export function planInfo(code: string): CataloguePlanInfo | undefined {
  return PLAN_CATALOGUE.find((plan) => plan.code === code);
}

/** Plans shown under one Pricing page switch, in list order. */
export function plansFor(audience: PlanAudience, list: CataloguePlanInfo[] = PLAN_CATALOGUE): CataloguePlanInfo[] {
  return list.filter((plan) => plan.audiences.includes(audience));
}

/** Add-ons, one event, one-time. Shown on the Pricing page; bought in the app once add-ons are live. */
export const ADD_ONS: Array<{ name: string; prices: Array<[plan: string, price: string]> }> = [
  { name: "Extra attendees", prices: [["Free", "+250 for ₹1,499 (once)"], ["Events plans", "+500 for ₹999 per event"], ["Basic", "+500 for ₹2,499 (up to 2,000)"], ["Starter", "+500 for ₹2,499 (up to 5,000)"], ["Growth", "+2,500 for ₹7,499"]] },
  { name: "Extra stalls", prices: [["Free", "+10 for ₹1,999 (once)"], ["Basic", "+25 for ₹2,999 (up to 100)"], ["Starter", "+25 for ₹3,999 (up to 250)"], ["Growth", "+50 for ₹5,999"]] },
  { name: "Extra team seat", prices: [["Any plan", "₹499 each"]] },
  { name: "Extra event on Growth Annual", prices: [["13th event onward", "₹9,999 each"]] },
];
