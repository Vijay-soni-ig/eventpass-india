import { GUIDES, type Guide } from "../content/guides";

export function publishedGuides(guides: Guide[] = GUIDES): Guide[] {
  return guides.filter((g) => g.status === "published");
}

export function findGuide(slug: string | undefined, guides: Guide[] = GUIDES): Guide | undefined {
  return slug ? guides.find((g) => g.slug === slug) : undefined;
}

export function guidePath(slug: string): string {
  return `/guides/${slug}`;
}

/** Words in the body, used for the "N min read" label (about 200 words a minute). */
export function guideReadingMinutes(guide: Guide): number {
  const words = guide.blocks
    .flatMap((b) => ("items" in b ? b.items : [b.text]))
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/** schema.org Article markup for a guide the page already shows in full. */
export function buildGuideJsonLd(guide: Guide, siteUrl = "https://exhibittix.com"): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: guide.title,
    description: guide.description,
    mainEntityOfPage: `${siteUrl}${guidePath(guide.slug)}`,
    datePublished: guide.publishedOn ?? guide.updatedOn,
    dateModified: guide.updatedOn,
    author: { "@type": "Organization", name: "ExhibitTix" },
    publisher: { "@type": "Organization", name: "ExhibitTix", url: siteUrl },
  };
}
