import { formatInr, type LivePlan } from "@/lib/planCatalogue";
import type { LiveCommission } from "@/lib/commission";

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

/** GET /api/pricing/plans: the same rows every purchase is charged from, so an admin's edit shows everywhere. */
export interface LivePlansResponse {
  plans: LivePlan[];
  addOnRates: LiveAddOnRate[];
  launchOffers?: LiveLaunchOffers;
  /** What ExhibitTix takes on paid orders. Null: nothing (0% commission). */
  commission?: LiveCommission | null;
}

/** "31 March 2027", in India time. */
export function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** The founding sentence, with the plans' own names. Null when the offer is off or not loaded: an offer is never promised from memory. */
export function foundingOfferText(offers: LiveLaunchOffers | undefined, plans: LivePlan[], noun = "organizers"): string | null {
  const founding = offers?.founding;
  if (!founding) return null;
  const named = (code: string) => plans.find((p) => p.code === code)?.name;
  const names = ["basic", "starter", "growth"].map(named).filter((name): name is string => Boolean(name));
  if (names.length === 0) return null;
  const discount = `${founding.discountPercent}% off ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} for ${founding.discountMonths} months`;
  const growth = named("growth");
  return `The first ${founding.slotLimit} ${noun} get ${founding.firstGrowthFree && growth ? `their first ${growth} event free and ${discount}` : discount}.`;
}

/** "Growth Annual is ₹99,000 for the first year if paid before 31 March 2027." Null when off or not loaded. */
export function annualOfferText(offers: LiveLaunchOffers | undefined, plans: LivePlan[]): string | null {
  const annual = offers?.annual;
  const name = plans.find((p) => p.code === "growth_annual")?.name;
  return annual && name ? `${name} is ${formatInr(annual.price)} for the first year if paid before ${formatDeadline(annual.deadline)}.` : null;
}
