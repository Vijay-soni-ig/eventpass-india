/**
 * Slugs of the help articles live at /help/:slug, for the sitemap. The content is in
 * src/content/help (the web app); a test (server/tests/guidesSitemap.test.ts) fails when this list
 * and that content disagree.
 */
export const PUBLISHED_HELP_SLUGS: readonly string[] = [
  "create-and-publish-an-event",
  "approve-exhibitors-automatically",
  "reuse-an-event-you-ran-before",
  "what-happens-when-you-cancel-an-event",
  "book-a-stall-as-an-exhibitor",
];
