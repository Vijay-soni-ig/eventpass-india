import { Router } from "express";
import { publicListingWhere, todayInIndia } from "../lib/expoCalendar";
import { prisma } from "../lib/prisma";
import { listLandingPaths } from "../lib/landingPages";
import { PUBLISHED_GUIDE_SLUGS } from "../lib/publishedGuides";
import { PUBLISHED_HELP_SLUGS } from "../lib/publishedHelp";
import { listedBusinessWhere } from "./publicExhibitorDirectory";

const router = Router();

const SITE_URL = (process.env.SITE_URL ?? "https://exhibittix.com").replace(/\/$/, "");

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Static public pages that should be indexed. Every path here must also be indexable in
 * getDefaultRobots (src/lib/seo.ts); a test enforces that. Deliberately absent:
 * - /organizer-demo: marked noindex on purpose.
 * - /exhibitions: the same list as /events, which is its canonical URL.
 * - /exhibition/:id: the same content as /event/:id, which is its canonical URL, so only the event URL is listed.
 * - /auth, dashboards, account and booking screens: private or transactional.
 */
export const MARKETING_SITEMAP_PATHS = [
  "/",
  "/organizers",
  "/exhibitors",
  "/pricing",
  "/events",
  "/find-organizers",
  "/about",
  "/contact",
  "/help",
  "/how-exhibitions-work",
  "/how-booking-works",
  "/privacy",
  "/terms",
  "/refund-policy",
  "/grievance",
  "/changelog",
  "/integrations",
] as const;

/** The guides list and each published guide. Empty until a guide is published (see publishedGuides.ts). */
export function guideSitemapPaths(slugs: readonly string[] = PUBLISHED_GUIDE_SLUGS): string[] {
  return slugs.length === 0 ? [] : ["/guides", ...slugs.map((slug) => `/guides/${slug}`)];
}

export function publicEventUrl(id: string): string {
  return `${SITE_URL}/event/${encodeURIComponent(id)}`;
}

router.get("/sitemap.xml", async (_req, res) => {
  const events = await prisma.event.findMany({
    where: {
      status: "PUBLISHED",
      visibility: "public",
      archivedAt: null,
    },
    select: {
      id: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  // Organizer public profiles: only those the organizer made public and that are not suspended,
  // exactly the set GET /api/public/organizers/:slug serves (everything else is a 404 there).
  const organizers = await prisma.organizer.findMany({
    where: { publicProfileEnabled: true, suspended: false },
    select: { slug: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
  });

  // The exhibitor directory and each listed business (only once at least one has opted in and been verified).
  const listedExhibitors = await prisma.exhibitorBusiness.findMany({ where: listedBusinessWhere, select: { id: true, updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 5000 });

  // The expo calendar and each expo in it that is still ahead.
  const expos = await prisma.expoListing.findMany({ where: { AND: [publicListingWhere, { endDate: { gte: todayInIndia() } }] }, select: { slug: true, updatedAt: true }, orderBy: { startDate: "asc" }, take: 5000 });

  // Search landing pages (a city, a category, a city and category): only those with upcoming events.
  const landingPaths = await listLandingPaths();

  const urls: Array<{ loc: string; lastmod?: Date }> = [
    ...MARKETING_SITEMAP_PATHS.map((path) => ({ loc: `${SITE_URL}${path}` })),
    ...PUBLISHED_HELP_SLUGS.map((slug) => ({ loc: `${SITE_URL}/help/${slug}` })),
    ...guideSitemapPaths().map((path) => ({ loc: `${SITE_URL}${path}` })),
    ...(listedExhibitors.length > 0 ? [{ loc: `${SITE_URL}/exhibitor-directory` }] : []),
    ...listedExhibitors.map((b) => ({ loc: `${SITE_URL}/exhibitor-directory/${encodeURIComponent(b.id)}`, lastmod: b.updatedAt })),
    ...(expos.length > 0 ? [{ loc: `${SITE_URL}/expo-calendar` }] : []),
    ...expos.map((e) => ({ loc: `${SITE_URL}/expo-calendar/${encodeURIComponent(e.slug)}`, lastmod: e.updatedAt })),
    ...landingPaths.map((path) => ({ loc: `${SITE_URL}${path}` })),
    ...events.map((event) => ({
      loc: publicEventUrl(event.id),
      lastmod: event.updatedAt,
    })),
    ...organizers.flatMap((organizer) => organizer.slug
      ? [{ loc: `${SITE_URL}/organizers/${encodeURIComponent(organizer.slug)}`, lastmod: organizer.updatedAt }]
      : []),
  ];

  const body = urls
    .map(({ loc, lastmod }) => [
      "  <url>",
      `    <loc>${escapeXml(loc)}</loc>`,
      lastmod ? `    <lastmod>${lastmod.toISOString()}</lastmod>` : null,
      "  </url>",
    ].filter(Boolean).join("\n"))
    .join("\n");

  res
    .type("application/xml")
    .set("Cache-Control", "public, max-age=300, s-maxage=300")
    .send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
    );
});

export default router;
