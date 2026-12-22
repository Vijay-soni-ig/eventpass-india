/**
 * Slugs of the guides that are live at /guides/:slug, for the sitemap. The content itself is in
 * src/content/guides (the web app); the server cannot import it, so this list is kept here and a
 * test (server/tests/guidesSitemap.test.ts) fails when the two disagree. Add a slug here in the
 * same change that sets the guide's status to "published".
 */
export const PUBLISHED_GUIDE_SLUGS: readonly string[] = [
  "how-to-run-a-trade-show-in-india",
  "how-to-price-and-sell-exhibition-stalls",
  "how-to-sell-event-tickets-online",
];
