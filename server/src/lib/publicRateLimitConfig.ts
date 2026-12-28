// How many public discovery and read requests one IP may make per 5 minutes.
//
// The default (300) is what production always uses. The browser E2E suite runs every spec from one runner IP,
// and as the suite grew it began to run out of this budget part-way through (pages then showed "Couldn't load
// events" and unrelated specs failed at random). That job raises the cap with PUBLIC_RATE_LIMIT_MAX.
// Like AUTH_RATE_LIMIT_MAX (lib/authRateLimitConfig.ts) it can only RAISE the limit, is capped, and is ignored
// entirely when NODE_ENV=production.
export const DEFAULT_PUBLIC_REQUEST_LIMIT = 300;
export const MAX_PUBLIC_REQUEST_LIMIT_OVERRIDE = 100_000;

/**
 * The same window's budget for reads of one named event (its page, tickets, schedule, hall map) and for the small lists
 * every page's header and footer need. Everyone on a venue's Wi-Fi shares one address, and opening an event page takes
 * about ten of these, so the discovery budget ran out after some 37 visitors. This one is enough for about 600. Search and
 * listing keep the small budget, which is what stops scraping.
 */
export const EVENT_PAGE_REQUEST_LIMIT = 6000;

export function resolveEventPageRequestLimit(env: Record<string, string | undefined> = process.env): number {
  return Math.max(EVENT_PAGE_REQUEST_LIMIT, resolvePublicRequestLimit(env));
}

/** The same window's budget for the whole seat map of an event, the largest answer there is: 600 visitors behind one address, some of them twice. */
export const SEAT_MAP_REQUEST_LIMIT = 900;

export function resolveSeatMapRequestLimit(env: Record<string, string | undefined> = process.env): number {
  return Math.max(SEAT_MAP_REQUEST_LIMIT, resolvePublicRequestLimit(env));
}

export function resolvePublicRequestLimit(env: Record<string, string | undefined> = process.env): number {
  if (env.NODE_ENV === "production") return DEFAULT_PUBLIC_REQUEST_LIMIT;
  const raw = env.PUBLIC_RATE_LIMIT_MAX?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_PUBLIC_REQUEST_LIMIT;
  const requested = Number(raw);
  if (requested < DEFAULT_PUBLIC_REQUEST_LIMIT) return DEFAULT_PUBLIC_REQUEST_LIMIT;
  return Math.min(requested, MAX_PUBLIC_REQUEST_LIMIT_OVERRIDE);
}
