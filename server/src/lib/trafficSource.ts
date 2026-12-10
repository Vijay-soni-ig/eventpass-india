/** utm_source / utm_campaign values: lower-case letters, digits, dash and underscore, at most 40 characters. */
export function cleanSourceTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return cleaned.length > 0 ? cleaned : null;
}
