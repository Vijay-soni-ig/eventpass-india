import type { ExpoCalendarEntry } from "@/hooks/useExpoCalendar";
import { joinDates } from "@/lib/dateRange";

const words = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", ...options });

/** "20–22 Feb 2027". */
export function expoDates(startDate: string, endDate: string): string {
  const full = (iso: string) => words(iso, { day: "numeric", month: "short", year: "numeric" });
  return startDate === endDate ? full(startDate) : joinDates(full(startDate), full(endDate));
}

export function expoDay(iso: string): string {
  return words(iso, { day: "numeric", month: "long", year: "numeric" });
}

export interface ExpoFilters { search: string; city: string; category: string }

export function filterExpos(entries: ExpoCalendarEntry[], { search, city, category }: ExpoFilters): ExpoCalendarEntry[] {
  const wanted = search.trim().toLowerCase();
  return entries.filter((e) =>
    (!city || e.city?.trim().toLowerCase() === city.toLowerCase())
    && (!category || e.category?.slug === category)
    && (!wanted || [e.name, e.city, e.venue, e.category?.name].some((text) => text?.toLowerCase().includes(wanted))));
}

/**
 * Expos under the month they start in. One that has already started is under this month,
 * so a list never opens with a month that is over.
 */
export function exposByMonth(entries: ExpoCalendarEntry[], today: string): { key: string; label: string; entries: ExpoCalendarEntry[] }[] {
  const months = new Map<string, ExpoCalendarEntry[]>();
  for (const entry of entries) {
    const key = (entry.startDate < today ? today : entry.startDate).slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), entry]);
  }
  return [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, list]) => ({ key, label: words(`${key}-01`, { month: "long", year: "numeric" }), entries: list }));
}

/** The cities and industries that are on the calendar, for the two filters. */
export function expoFilterOptions(entries: ExpoCalendarEntry[]): { cities: string[]; categories: { slug: string; name: string }[] } {
  const cities = new Map<string, string>();
  const categories = new Map<string, string>();
  for (const e of entries) {
    const city = e.city?.trim();
    if (city && !cities.has(city.toLowerCase())) cities.set(city.toLowerCase(), city);
    if (e.category) categories.set(e.category.slug, e.category.name);
  }
  return {
    cities: [...cities.values()].sort((a, b) => a.localeCompare(b)),
    categories: [...categories].map(([slug, name]) => ({ slug, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
