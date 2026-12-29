/** utm_source / utm_campaign values: lower-case letters, digits, dash and underscore, at most 40 characters. Same rule as the server. */
export function cleanSourceTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return cleaned.length > 0 ? cleaned : null;
}

export interface TrafficSource { source: string; campaign: string | null; at: number }

const STORAGE_KEY = "exhibittix.trafficSource";
/** A visitor who bought within a week of following a tagged link is credited to it. */
export const SOURCE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The tag on a landing URL, or null when the link is not tagged. */
export function sourceFromSearch(search: string, now = Date.now()): TrafficSource | null {
  const params = new URLSearchParams(search);
  const source = cleanSourceTag(params.get("utm_source"));
  if (!source) return null;
  return { source, campaign: cleanSourceTag(params.get("utm_campaign")), at: now };
}

/** Remembers the latest tagged link the visitor followed. Never throws (storage can be blocked). */
export function rememberSource(search: string, now = Date.now()): void {
  const found = sourceFromSearch(search, now);
  if (!found) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(found)); } catch { /* storage blocked: attribution is best effort */ }
}

export function recallSource(now = Date.now()): { source: string; campaign: string | null } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TrafficSource>;
    const source = cleanSourceTag(parsed.source);
    if (!source || typeof parsed.at !== "number" || now - parsed.at > SOURCE_TTL_MS) return null;
    return { source, campaign: cleanSourceTag(parsed.campaign) };
  } catch {
    return null;
  }
}

/** The places an organizer shares an event link from. */
export const SHARE_SOURCES = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "email", label: "Email" },
  { value: "poster", label: "Poster or QR code" },
] as const;

/** The link with its source (and optional campaign) added, keeping anything already in it. */
export function tagLink(url: string, source: string | null, campaign?: string | null): string {
  const cleanSource = cleanSourceTag(source);
  if (!cleanSource) return url;
  const parsed = new URL(url);
  parsed.searchParams.set("utm_source", cleanSource);
  const cleanCampaign = cleanSourceTag(campaign);
  if (cleanCampaign) parsed.searchParams.set("utm_campaign", cleanCampaign);
  else parsed.searchParams.delete("utm_campaign");
  return parsed.toString();
}

export function sourceLabel(source: string | null): string {
  if (!source) return "Direct or untagged";
  // Added by the QR code on an exhibitor's stall postcard; not a place an organizer shares from.
  if (source === "postcard") return "Stall postcard";
  // Added by the QR code on a "You are here" sign in the hall.
  if (source === "hall-sign") return "Sign in the hall";
  // Added by the tickets and stall map on the organizer's own website.
  if (source === "website") return "Your website";
  return SHARE_SOURCES.find((item) => item.value === source)?.label ?? source;
}
