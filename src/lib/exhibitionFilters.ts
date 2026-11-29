export interface ExhibitionFilters {
  state: string;
  city: string;
  categoryId: string;
  /** Rupees, kept as the typed text so an empty box means "no limit". */
  minPrice: string;
  maxPrice: string;
  dateFrom: string;
  dateTo: string;
  sort: "soonest" | "newest" | "title";
}

export const EMPTY_FILTERS: ExhibitionFilters = { state: "", city: "", categoryId: "", minPrice: "", maxPrice: "", dateFrom: "", dateTo: "", sort: "soonest" };

export function countActiveFilters(filters: ExhibitionFilters): number {
  return [filters.state, filters.city, filters.categoryId, filters.minPrice, filters.maxPrice, filters.dateFrom, filters.dateTo, filters.sort !== "soonest" ? filters.sort : ""].filter(Boolean).length;
}

/** "" -> undefined, otherwise a non-negative number (anything else is ignored rather than sent). */
export function toPrice(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}
