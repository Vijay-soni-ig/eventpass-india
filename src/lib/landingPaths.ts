/** The address of a search landing page: a city, a category, or both. Slugs only, lower case. */
export function landingPath(city: string | null, category: string | null): string {
  if (city && category) return `/events/in/${encodeURIComponent(city)}/${encodeURIComponent(category)}`;
  if (city) return `/events/in/${encodeURIComponent(city)}`;
  return `/events/category/${encodeURIComponent(category ?? "")}`;
}

/** The same slug the server gives a city name ("Navi Mumbai" -> "navi-mumbai"), so a city name can link to its landing page. */
export function citySlugFromName(name: string): string {
  return name.trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
