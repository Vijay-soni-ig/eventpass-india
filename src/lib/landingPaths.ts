/** The address of a search landing page: a city, a category, or both. Slugs only, lower case. */
export function landingPath(city: string | null, category: string | null): string {
  if (city && category) return `/events/in/${encodeURIComponent(city)}/${encodeURIComponent(category)}`;
  if (city) return `/events/in/${encodeURIComponent(city)}`;
  return `/events/category/${encodeURIComponent(category ?? "")}`;
}
