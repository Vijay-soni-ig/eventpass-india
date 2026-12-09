/**
 * "Venue, City" for display. Organizers often type the city (or the same name twice) into the
 * venue, so repeated parts are dropped and the city is added only when the venue does not name it.
 */
export function formatPlace(venue: string | null | undefined, city: string | null | undefined): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...(venue ?? "").split(","), city ?? ""]) {
    const part = raw.trim();
    const key = part.toLowerCase();
    if (!part || seen.has(key)) continue;
    seen.add(key);
    parts.push(part);
  }
  return parts.join(", ");
}
