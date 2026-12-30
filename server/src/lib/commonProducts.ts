/** At most this many, so they fit in a couple of rows on a phone. */
const MAX = 8;

/**
 * The products several exhibitors show, most common first, out of what each typed ("Solar panels, LED lighting").
 * A product only one exhibitor names is left out: as a filter it would find that one company, which the search does too.
 */
export function commonProducts(lists: Array<string | null>): string[] {
  const seen = new Map<string, { name: string; count: number }>();
  for (const list of lists) {
    const names = new Map((list ?? "").split(/[,;\n]/).map((name) => name.trim().replace(/\s+/g, " ")).filter((name) => name.length > 1 && name.length <= 40).map((name) => [name.toLowerCase(), name]));
    for (const [key, name] of names) {
      const entry = seen.get(key);
      if (entry) entry.count += 1;
      else seen.set(key, { name, count: 1 });
    }
  }
  return [...seen.values()].filter((entry) => entry.count > 1).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, MAX).map((entry) => entry.name);
}
