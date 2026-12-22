/**
 * The Featured listing price list. A paid Featured listing puts an event first in the public events list (when sorted
 * by date) with a Featured badge for a fixed number of days. Prices are decided here, on the server, and the browser
 * only names a pack. These are our own launch prices, not taken from a market survey: a week is a low-risk trial, a
 * month gives the best day rate. Change them here; nothing else stores a price.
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

/**
 * Which featured ones go first right now. When more are live than there are places, they take turns: every hour the
 * places move on through the whole list, so each buyer gets the same share of the top. `ids` must be in a fixed order.
 */
export function featuredTurn(ids: readonly string[], places: number, now: Date = new Date()): string[] {
  if (places <= 0) return [];
  if (ids.length <= places) return [...ids];
  const start = (Math.floor(now.getTime() / 3_600_000) * places) % ids.length;
  return Array.from({ length: places }, (_, i) => ids[(start + i) % ids.length]);
}

export function featuredPack(id: string): FeaturedPack | null {
  return FEATURED_PACKS.find((p) => p.id === id) ?? null;
}

/**
 * Featured placement for an exhibitor business in the public exhibitor directory: a Featured tag and first place for a
 * longer run than an event gets, because an exhibitor is promoting a brand, not one date. Prices chosen against the
 * event pack list above (about a third of a day's event rate per day for the long pack).
 */
export interface FeaturedExhibitorPack {
  id: "month" | "quarter" | "half";
  days: number;
  amount: number;
  label: string;
}

export const FEATURED_EXHIBITOR_PACKS: readonly FeaturedExhibitorPack[] = [
  { id: "month", days: 30, amount: 999, label: "30 days" },
  { id: "quarter", days: 90, amount: 2499, label: "90 days" },
  { id: "half", days: 180, amount: 3999, label: "180 days" },
];

export function featuredExhibitorPack(id: string): FeaturedExhibitorPack | null {
  return FEATURED_EXHIBITOR_PACKS.find((p) => p.id === id) ?? null;
}
