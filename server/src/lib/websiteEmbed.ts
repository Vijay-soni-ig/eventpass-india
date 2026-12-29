import { normalizeHttpUrl } from "./httpUrl";

/** Most websites one organizer may approve. */
export const MAX_EMBED_DOMAINS = 10;

export const EMBED_VIEWS = ["tickets", "stalls", "both"] as const;
export type EmbedView = (typeof EMBED_VIEWS)[number];

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The host name of a website an organizer typed ("https://www.MyExpo.com/tickets" gives "myexpo.com"), or null when it
 * is not one. The result goes into a response header, so it is only ever letters, digits, dots and dashes: no port, no
 * wildcard, no IP address and no local name.
 */
export function embedDomain(raw: string): string | null {
  const url = normalizeHttpUrl(raw);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.port || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2 || !labels.every((label) => HOST_LABEL.test(label))) return null;
  // A top-level domain is never a number (that is an IP address) and these are never public websites.
  const last = labels[labels.length - 1];
  if (!/[a-z]/.test(last) || ["localhost", "local", "internal"].includes(last)) return null;
  return host;
}

/** Who may show the embed page in a frame: our own site (for the preview) and the organizer's approved websites, over https. */
export function embedFrameAncestors(domains: string[]): string {
  const hosts = domains.map(embedDomain).filter((host): host is string => host !== null);
  return ["'self'", ...hosts.flatMap((host) => [`https://${host}`, `https://www.${host}`])].join(" ");
}
