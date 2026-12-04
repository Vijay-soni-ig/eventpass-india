/**
 * When has an event ended?
 *
 * Event and exhibition dates are stored as dates (midnight UTC), not date-times, so an event
 * that ends on 11 December is still running for all of 11 December. It has ended once that whole
 * day is over, or once an organizer has marked it COMPLETED. Nothing flips PUBLISHED to
 * COMPLETED by itself, so every public read and every ticket purchase derives "ended" from the
 * dates instead of trusting the status alone.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** Statuses a public visitor can still open. COMPLETED keeps the page up after the event. */
export const PUBLIC_EVENT_STATUSES = ["PUBLISHED", "COMPLETED"] as const;

export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function eventHasEnded(
  event: { status?: string | null; startDate?: Date | null; endDate?: Date | null },
  now: Date = new Date(),
): boolean {
  if (event.status === "COMPLETED") return true;
  const last = event.endDate ?? event.startDate;
  if (!last) return false;
  return startOfUtcDay(last).getTime() + DAY_MS <= now.getTime();
}
