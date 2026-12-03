export interface CatalogCity {
  id: string;
  name: string;
  slug: string;
  state?: string | null;
  aliases: string[];
  imageUrl: string | null;
  imageSmallUrl: string | null;
  imageAlt: string | null;
  imageCredit: string | null;
  imageSourceUrl?: string | null;
  featured: boolean;
}

const norm = (v: string) => v.trim().toLowerCase();

/** Find the catalogue city for a free-text city value from event data.
 *  Matches name, slug or any alias, case-insensitively ("Bangalore" finds Bengaluru). */
export function findCatalogCity(catalog: CatalogCity[], value: string | null | undefined): CatalogCity | null {
  if (!value) return null;
  const v = norm(value);
  return catalog.find((c) => norm(c.name) === v || c.slug === v || c.aliases.some((a) => norm(a) === v)) ?? null;
}

/** Merge several event-city values that point at the same catalogue city
 *  (e.g. "Bangalore" and "Bengaluru") into one tile; unknown cities stay as they are.
 *  Order: catalogue order first, then the rest by event count. */
export function mergeCityTiles<T extends { value: string; label: string; count: number }>(
  derived: T[],
  catalog: CatalogCity[],
): Array<{ value: string; label: string; count: number; catalog: CatalogCity | null }> {
  const tiles = new Map<string, { value: string; label: string; count: number; catalog: CatalogCity | null }>();
  for (const d of derived) {
    const c = findCatalogCity(catalog, d.value);
    const key = c ? `c:${c.id}` : `v:${norm(d.value)}`;
    const existing = tiles.get(key);
    if (existing) existing.count += d.count;
    else tiles.set(key, { value: c ? c.name : d.value, label: c ? c.name : d.label, count: d.count, catalog: c });
  }
  const order = new Map(catalog.map((c, i) => [c.id, i] as const));
  return Array.from(tiles.values()).sort((a, b) => {
    const ai = a.catalog ? order.get(a.catalog.id)! : Number.MAX_SAFE_INTEGER;
    const bi = b.catalog ? order.get(b.catalog.id)! : Number.MAX_SAFE_INTEGER;
    return ai - bi || b.count - a.count || a.label.localeCompare(b.label);
  });
}
