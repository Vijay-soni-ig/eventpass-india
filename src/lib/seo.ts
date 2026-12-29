export interface SeoConfig {
  title?: string;
  description?: string;
  canonicalUrl?: string;
  robots?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  ogType?: string;
  twitterCard?: string;
}

const SITE_URL = "https://exhibittix.com";
const DEFAULT_OG_IMAGE = "/og-image.jpg";
export const DEFAULT_TITLE = "ExhibitTix | Events & Exhibitions in India";
const DEFAULT_DESCRIPTION =
  "ExhibitTix is a platform to discover events and exhibitions across India, book tickets and stalls, and run events.";

export function absoluteUrl(value: string): string {
  try {
    return new URL(value, SITE_URL).toString();
  } catch {
    return SITE_URL;
  }
}

function upsertMeta(attribute: "name" | "property", key: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(
    `meta[${attribute}="${CSS.escape(key)}"]`,
  );

  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }

  element.setAttribute("content", content);
}

function upsertLink(rel: string, href: string) {
  let element = document.head.querySelector<HTMLLinkElement>(
    `link[rel="${CSS.escape(rel)}"]`,
  );

  if (!element) {
    element = document.createElement("link");
    element.setAttribute("rel", rel);
    document.head.appendChild(element);
  }

  element.setAttribute("href", href);
}

export function getCanonicalUrl(pathname = window.location.pathname): string {
  const normalizedPath = pathname === "/" ? "/" : `/${pathname.replace(/^\/+|\/+$/g, "")}`;
  return absoluteUrl(normalizedPath);
}

export function getDefaultRobots(pathname = window.location.pathname): string {
  const indexablePaths = [
    /^\/$/,
    /^\/events\/?$/,
    /^\/events\/in\/[a-z0-9-]+(\/[a-z0-9-]+)?\/?$/,
    /^\/events\/category\/[a-z0-9-]+\/?$/,
    /^\/event\/[^/]+\/?$/,
    /^\/event\/[^/]+\/participants\/[^/]+\/?$/,
    /^\/exhibitions\/?$/,
    /^\/exhibition\/[^/]+\/?$/,
    /^\/exhibition\/[^/]+\/exhibit\/?$/,
    /^\/organizers\/?$/,
    /^\/organizers\/[^/]+\/?$/,
    /^\/exhibitors\/?$/,
    /^\/help\/[a-z0-9-]+\/?$/,
    /^\/changelog\/?$/,
    /^\/integrations\/?$/,
    /^\/find-organizers\/?$/,
    /^\/expo-calendar(\/[a-z0-9-]+)?\/?$/,
    /^\/exhibitor-directory\/?$/,
    /^\/exhibitor-directory\/[^/]+\/?$/,
    /^\/guides\/?$/,
    /^\/guides\/[a-z0-9-]+\/?$/,
    /^\/(pricing|about|contact|help|how-booking-works|how-exhibitions-work|refund-policy|terms|privacy|grievance)\/?$/,
  ];

  return indexablePaths.some((pattern) => pattern.test(pathname))
    ? "index,follow"
    : "noindex,nofollow";
}

export function applySeo(config: SeoConfig = {}) {
  const title = config.title?.trim() || DEFAULT_TITLE;
  const description = config.description?.trim() || DEFAULT_DESCRIPTION;
  const canonicalUrl = absoluteUrl(config.canonicalUrl || getCanonicalUrl());
  const robots = config.robots?.trim() || getDefaultRobots();
  const ogTitle = config.ogTitle?.trim() || title;
  const ogDescription = config.ogDescription?.trim() || description;
  const ogType = config.ogType?.trim() || "website";
  const twitterCard = config.twitterCard?.trim() || "summary_large_image";

  document.title = title;

  upsertMeta("name", "description", description);
  upsertMeta("name", "robots", robots);
  upsertMeta("property", "og:title", ogTitle);
  upsertMeta("property", "og:description", ogDescription);
  upsertMeta("property", "og:type", ogType);
  upsertMeta("property", "og:url", canonicalUrl);
  upsertMeta("name", "twitter:card", twitterCard);
  upsertMeta("name", "twitter:title", ogTitle);
  upsertMeta("name", "twitter:description", ogDescription);

  // Pages without their own image share the site image, so a shared link always has a preview.
  const ogImage = absoluteUrl(config.ogImage || DEFAULT_OG_IMAGE);
  upsertMeta("property", "og:image", ogImage);
  upsertMeta("name", "twitter:image", ogImage);

  upsertLink("canonical", canonicalUrl);
}

export const seoDefaults = {
  title: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  siteUrl: SITE_URL,
} as const;
