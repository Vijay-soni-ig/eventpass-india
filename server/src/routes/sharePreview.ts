import { Router } from "express";
import { prisma } from "../lib/prisma";
import { escapeXml, publicEventUrl } from "./sitemap";
import { loadLandingPage, landingPath } from "../lib/landingPages";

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
          venue: true, city: true, seoTitle: true, seoDescription: true, seoImageUrl: true, attendanceMode: true,
          organizer: { select: { name: true } },
          // Only what a buyer can actually see and buy: active ticket types of this event.
          ticketTypes: { where: { status: "ACTIVE" }, orderBy: { sortOrder: "asc" }, select: { name: true, price: true, currency: true, saleStartsAt: true, saleEndsAt: true }, take: 20 },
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

  const now = new Date();
  const onSale = found.ticketTypes.filter((t) => (!t.saleStartsAt || t.saleStartsAt <= now) && (!t.saleEndsAt || t.saleEndsAt >= now));
  const offers = onSale.map((t) => ({
    "@type": "Offer",
    name: t.name,
    price: Number(t.price).toFixed(2),
    priceCurrency: t.currency,
    availability: "https://schema.org/InStock",
    url,
    ...(t.saleStartsAt ? { validFrom: t.saleStartsAt.toISOString() } : {}),
  }));
  const attendanceMode = { IN_PERSON: "Offline", ONLINE: "Online", HYBRID: "Mixed" }[found.attendanceMode] ?? "Offline";
  // Online events have no street address; the join link is for ticket holders and is never put on a public page.
  const placeLd = where && found.attendanceMode !== "ONLINE" ? { location: { "@type": "Place", name: found.venue ?? found.city, address: where } } : {};
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: found.title,
    description,
    image: [image],
    url,
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: `https://schema.org/${attendanceMode}EventAttendanceMode`,
    ...(found.startDate ? { startDate: found.startDate.toISOString().slice(0, 10) } : {}),
    ...(found.endDate ? { endDate: found.endDate.toISOString().slice(0, 10) } : {}),
    ...placeLd,
    ...(offers.length ? { offers } : {}),
    organizer: { "@type": "Organization", name: found.organizer.name },
  };
  const priceText = (t: { name: string; price: unknown; currency: string }) =>
    `${t.name}: ${Number(t.price) === 0 ? "Free" : `${t.currency === "INR" ? "₹" : `${t.currency} `}${Number(t.price).toLocaleString("en-IN")}`}`;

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
${found.description ? `<p>${e(clip(found.description, 1500))}</p>` : ""}
<p>Organized by ${e(found.organizer.name)}</p>
${onSale.length ? `<h2>Tickets</h2><ul>${onSale.map((t) => `<li>${e(priceText(t))}</li>`).join("")}</ul>` : ""}
<p><a href="${e(url)}">View event and get tickets on ExhibitTix</a></p>
</body>
</html>
`;
  res.type("html").set("Cache-Control", "public, max-age=300, s-maxage=300").send(html);
});

/**
 * Crawler page for the search landing pages (/events/in/:city, /events/category/:category and
 * /events/in/:city/:category): the same heading, text, event list and links the app shows, as plain HTML that needs no
 * JavaScript. nginx sends crawlers here (it rewrites the landing URL to this one); people get the app.
 */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

router.get("/share/landing", async (req, res) => {
  const city = typeof req.query.city === "string" && SLUG.test(req.query.city) ? req.query.city : null;
  const category = typeof req.query.category === "string" && SLUG.test(req.query.category) ? req.query.category : null;
  const page = city || category ? await loadLandingPage(city, category) : null;
  if (!page) {
    res.status(404).type("text/plain").send("No upcoming events here");
    return;
  }

  const e = escapeXml;
  const url = `${SITE_URL}${page.path}`;
  const { copy } = page;
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Events", item: `${SITE_URL}/events` },
        { "@type": "ListItem", position: 3, name: copy.heading, item: url },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: copy.heading,
      itemListElement: page.topEvents.map((event, index) => ({ "@type": "ListItem", position: index + 1, url: publicEventUrl(event.id), name: event.title })),
    },
  ];
  const eventItems = page.topEvents.map((event) => {
    const facts = [dateText(event.startDate ? new Date(event.startDate) : null, event.endDate ? new Date(event.endDate) : null), [event.venue, event.city].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
    return `<li><a href="${e(publicEventUrl(event.id))}">${e(event.title)}</a>${facts ? ` <span>${e(facts)}</span>` : ""}</li>`;
  }).join("\n");
  const categoryLinks = page.categories.map((item) => `<li><a href="${e(SITE_URL + landingPath(page.city?.slug ?? null, item.slug))}">${e(item.name)} (${item.count})</a></li>`).join("");
  const cityLinks = page.cities.map((item) => `<li><a href="${e(SITE_URL + landingPath(item.slug, page.category?.slug ?? null))}">${e(item.name)} (${item.count})</a></li>`).join("");
  const faqs = copy.faqs.map((faq) => `<h3>${e(faq.question)}</h3><p>${e(faq.answer)}</p>`).join("");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${e(copy.title)}</title>
<meta name="description" content="${e(copy.description.slice(0, 160))}">
<link rel="canonical" href="${e(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ExhibitTix">
<meta property="og:title" content="${e(copy.title)}">
<meta property="og:description" content="${e(copy.description.slice(0, 160))}">
<meta property="og:url" content="${e(url)}">
<meta property="og:image" content="${e(DEFAULT_IMAGE)}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>
<script>location.replace(${JSON.stringify(url).replace(/</g, "\\u003c")});</script>
</head>
<body>
<h1>${e(copy.heading)}</h1>
${copy.intro.map((paragraph) => `<p>${e(paragraph)}</p>`).join("")}
<ul>
${eventItems}
</ul>
${categoryLinks ? `<h2>Browse by category</h2><ul>${categoryLinks}</ul>` : ""}
${cityLinks ? `<h2>Browse by city</h2><ul>${cityLinks}</ul>` : ""}
<h2>Questions</h2>
${faqs}
<p><a href="${e(SITE_URL)}/events">See all events on ExhibitTix</a></p>
</body>
</html>
`;
  res.type("html").set("Cache-Control", "public, max-age=300, s-maxage=300").send(html);
});

export default router;
