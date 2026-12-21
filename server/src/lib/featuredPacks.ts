/**
 * The Featured listing price list. A paid Featured listing puts an event first in the public events list (when sorted
 * by date) with a Featured badge for a fixed number of days. Prices are decided here, on the server, and the browser
 * only names a pack. Chosen against what Indian event platforms charge for promoted listings: a week is a low-risk
 * trial, a month gives the best day rate. Change them here; nothing else stores a price.
 */
export interface FeaturedPack {
  id: "week" | "fortnight" | "month";
  days: number;
  /** Rupees, before any tax (none is charged while ExhibitTix is not GST registered). */
  amount: number;
  label: string;
}

export const FEATURED_PACKS: readonly FeaturedPack[] = [
  { id: "week", days: 7, amount: 1499, label: "7 days" },
  { id: "fortnight", days: 14, amount: 2499, label: "14 days" },
  { id: "month", days: 30, amount: 3999, label: "30 days" },
];

/** How long an organizer has to pay after choosing a pack. */
export const FEATURED_PAYMENT_WINDOW_HOURS = 2;
/** How many featured events the public list puts first on its first page, so a busy week cannot bury everything else. */
export const MAX_FEATURED_FIRST = 6;

export function featuredPack(id: string): FeaturedPack | null {
  return FEATURED_PACKS.find((p) => p.id === id) ?? null;
}
