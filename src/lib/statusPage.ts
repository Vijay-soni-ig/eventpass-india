/**
 * The public status page (an outside service, set up by the team). The link appears in the footer and
 * on the changelog only when VITE_STATUS_PAGE_URL is set at build time to an https address.
 */
export function parseStatusPageUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export const STATUS_PAGE_URL = parseStatusPageUrl(import.meta.env.VITE_STATUS_PAGE_URL);
