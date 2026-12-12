/**
 * Loads every page of a paged list: the pages are requested one after another until all `total` items are in, a
 * page comes back empty, or `maxPages` is reached (a safety stop, so a runaway list cannot loop forever).
 */
export async function fetchAllPages<T>(
  fetchPage: (page: number) => Promise<{ items: T[]; total: number }>,
  maxPages = 20,
): Promise<{ items: T[]; total: number }> {
  const items: T[] = [];
  let total = 0;
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await fetchPage(page);
    total = result.total;
    if (result.items.length === 0) break;
    items.push(...result.items);
    if (items.length >= total) break;
  }
  return { items, total };
}
