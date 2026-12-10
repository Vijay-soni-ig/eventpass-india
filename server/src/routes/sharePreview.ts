import { Router } from "express";
import { prisma } from "../lib/prisma";
import { escapeXml, publicEventUrl } from "./sitemap";

/**
 * Link-preview page for /event/:id, served by nginx only to crawlers and chat apps (WhatsApp, Facebook, LinkedIn,
 * Telegram, Slack, X, Google, Bing) that do not run JavaScript. The single-page app's index.html carries the home
 * page's title and picture, so without this every shared event link previewed as the generic site.
 * People never see this page: a script sends a real browser on to the app. Only published, public, unarchived
 * events are served, the same set as the sitemap, and nothing private is included.
 */
const router = Router();

const SITE_URL = (process.env.SITE_URL ?? "https://exhibittix.com").replace(/\/$/, "");
const DEFAULT_IMAGE = `${SITE_URL}/og-image.jpg`;

function absoluteUrl(value: string | null | undefined): string {
  if (!value) return DEFAULT_IMAGE;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return `${SITE_URL}${value}`;
  return DEFAULT_IMAGE;
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function dateText(start: Date | null, end: Date | null): string | null {
  if (!start) return null;
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return end && end.getTime() !== start.getTime() ? `${fmt(start)} to ${fmt(end)}` : fmt(start);
}

router.get("/share/event/:id", async (req, res) => {
  const id = req.params.id;
  const found = /^[0-9a-f-]{36}$/i.test(id)
    ? await prisma.event.findFirst({
        where: { id, status: "PUBLISHED", visibility: "public", archivedAt: null },
        select: {
          id: true, title: true, description: true, coverImageUrl: true, startDate: true, endDate: true,
          venue: true, city: true, seoTitle: true, seoDescription: true, seoImageUrl: true,
          organizer: { select: { name: true } },
        },
      })
    : null;
  if (!found) {
    res.status(404).type("text/plain").send("Event not found");
    return;
  }

  const url = publicEventUrl(found.id);
  const when = dateText(found.startDate, found.endDate);
  const where = [found.venue, found.city].filter(Boolean).join(", ");
  const title = clip(found.seoTitle?.trim() || `${found.title} | ExhibitTix`, 90);
  const facts = [when, where].filter(Boolean).join(" · ");
  const description = clip(found.seoDescription?.trim() || [facts, found.description ?? ""].filter(Boolean).join(". ") || `${found.title} on ExhibitTix.`, 200);
  const image = absoluteUrl(found.seoImageUrl || found.coverImageUrl);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: found.title,
    description,
    image: [image],
    url,
    ...(found.startDate ? { startDate: found.startDate.toISOString().slice(0, 10) } : {}),
    ...(found.endDate ? { endDate: found.endDate.toISOString().slice(0, 10) } : {}),
    ...(where ? { location: { "@type": "Place", name: found.venue ?? found.city, address: where } } : {}),
    organizer: { "@type": "Organization", name: found.organizer.name },
  };

  const e = escapeXml;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${e(title)}</title>
<meta name="description" content="${e(description)}">
<link rel="canonical" href="${e(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ExhibitTix">
<meta property="og:title" content="${e(title)}">
<meta property="og:description" content="${e(description)}">
<meta property="og:url" content="${e(url)}">
<meta property="og:image" content="${e(image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${e(title)}">
<meta name="twitter:description" content="${e(description)}">
<meta name="twitter:image" content="${e(image)}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>
<script>location.replace(${JSON.stringify(url).replace(/</g, "\\u003c")});</script>
</head>
<body>
<h1>${e(found.title)}</h1>
${facts ? `<p>${e(facts)}</p>` : ""}
<p>Organized by ${e(found.organizer.name)}</p>
<p><a href="${e(url)}">View event and get tickets on ExhibitTix</a></p>
</body>
</html>
`;
  res.type("html").set("Cache-Control", "public, max-age=300, s-maxage=300").send(html);
});

export default router;
