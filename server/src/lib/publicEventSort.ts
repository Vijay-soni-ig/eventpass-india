/**
 * Orders for the public events list that the database cannot sort on its own: by the price the
 * card shows ("From ₹X") and by popularity. Pure, so the rules can be tested without a database.
 */

export type PriceSortItem = {
  id: string;
  startDate: Date | null;
  /** What the card shows: null when the event shows no price (ticketing off, nothing on sale). */
  ticketSummary: { minPrice: number; soldOut: boolean } | null;
};

export type PopularitySortItem = {
  id: string;
  startDate: Date | null;
  /** People who saved it, tickets issued and confirmed registrations without a ticket. */
  popularity: number;
};

/** Ties fall back to the list's own date order: soonest first upcoming, most recent first past. */
function byDate(a: { id: string; startDate: Date | null }, b: { id: string; startDate: Date | null }, when: "upcoming" | "past"): number {
  const missing = when === "past" ? -Infinity : Infinity;
  const at = a.startDate?.getTime() ?? missing;
  const bt = b.startDate?.getTime() ?? missing;
  if (at !== bt) return when === "past" ? bt - at : at - bt;
  return a.id.localeCompare(b.id);
}

/**
 * By the "From" price on the card, in either direction. Events that can still be bought come first;
 * sold-out events follow, then events that show no price, so neither jumps ahead of a real price.
 */
export function sortByPrice<T extends PriceSortItem>(items: T[], direction: "low" | "high", when: "upcoming" | "past"): T[] {
  const group = (item: PriceSortItem) => (item.ticketSummary === null ? 2 : item.ticketSummary.soldOut ? 1 : 0);
  return [...items].sort((a, b) => {
    const ga = group(a);
    const gb = group(b);
    if (ga !== gb) return ga - gb;
    if (ga === 0) {
      const diff = a.ticketSummary!.minPrice - b.ticketSummary!.minPrice;
      if (diff !== 0) return direction === "low" ? diff : -diff;
    }
    return byDate(a, b, when);
  });
}

/** Most popular first. */
export function sortByPopularity<T extends PopularitySortItem>(items: T[], when: "upcoming" | "past"): T[] {
  return [...items].sort((a, b) => b.popularity - a.popularity || byDate(a, b, when));
}

export type RatingSortItem = {
  id: string;
  startDate: Date | null;
  /** The rating that counts for this list: the event's own once it is over, its organizer's before. */
  rating: { average: number; count: number } | null;
};

/** Top rated first; more answers break a tie, then the list's own date order. Unrated events go last. */
export function sortByRating<T extends RatingSortItem>(items: T[], when: "upcoming" | "past"): T[] {
  return [...items].sort((a, b) => {
    if (!a.rating || !b.rating) {
      if (a.rating !== b.rating) return a.rating ? -1 : 1;
      return byDate(a, b, when);
    }
    return b.rating.average - a.rating.average || b.rating.count - a.rating.count || byDate(a, b, when);
  });
}
