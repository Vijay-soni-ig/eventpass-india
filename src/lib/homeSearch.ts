/** Builds the discovery address for a typed search; the visitor's chosen city narrows it. */
export function homeSearchPath(query: string, city: string | null): string {
  const params = new URLSearchParams();
  const q = query.trim();
  if (q) params.set("q", q);
  if (city) params.set("city", city);
  const search = params.toString();
  return search ? `/events?${search}` : "/events";
}
