/**
 * The address a search opens. From any page it is the events list for those words, narrowed to the visitor's city.
 * On the events list itself (`current` = its query string) the filters already chosen stay, and an empty box clears the words.
 */
export function eventSearchPath(query: string, city: string | null, current: string | null = null): string {
  const params = new URLSearchParams(current ?? "");
  const q = query.trim();
  params.delete("search");
  params.delete("page");
  if (q) params.set("q", q);
  else params.delete("q");
  if (current === null && city) params.set("city", city);
  const search = params.toString();
  return search ? `/events?${search}` : "/events";
}
