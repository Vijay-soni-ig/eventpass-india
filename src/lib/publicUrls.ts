const EVENT_PATH_PREFIX = "/event";

export function getPublicEventPath(eventId: string): string {
  const normalizedId = eventId.trim();
  if (!normalizedId) {
    throw new Error("Event ID is required to build a public event URL.");
  }

  return `${EVENT_PATH_PREFIX}/${encodeURIComponent(normalizedId)}`;
}

/** The event page with its hall map open on one stall: the link an exhibitor shares and their postcard's QR code opens. */
export function getStallPath(eventId: string, stallId: string): string {
  return `${getPublicEventPath(eventId)}?stall=${encodeURIComponent(stallId)}`;
}

export function getPublicEventUrl(eventId: string): string {
  return getPublicEventPath(eventId);
}

export function isCanonicalEventPath(pathname: string): boolean {
  return /^\/event\/[^/]+$/.test(pathname);
}

/**
 * Canonical public detail path for anything rendered as an Exhibition-shaped
 * card. Events (linked or standalone) always resolve through /event/:eventId;
 * only a genuinely legacy record with no Event falls back to /exhibition/:id.
 * Never build these paths by hand — a typo here 404s every card that uses it.
 */
export function getPublicDetailPath(item: { id: string; eventId?: string | null }): string {
  return item.eventId ? getPublicEventPath(item.eventId) : `/exhibition/${encodeURIComponent(item.id)}`;
}

/**
 * Saving is keyed by Exhibition id on the server. A standalone Event (no
 * linked Exhibition) is surfaced with its own event id as `id`, so there is
 * nothing to save against yet — callers should not offer a Save control.
 */
export function canSaveListing(item: { id: string; eventId?: string | null }): boolean {
  return !item.eventId || item.id !== item.eventId;
}
