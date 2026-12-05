import type { Prisma } from "@prisma/client";

/**
 * Homepage slider banners. An organizer asks for a spot for one of their live events; a platform admin approves it.
 * Rules live here (pure) so the routes and the tests agree.
 */

/** The slider never shows more than this many banners at once. */
export const MAX_LIVE_BANNERS = 5;
/** Pending or approved-and-not-finished requests one organizer may have at a time. */
export const MAX_OPEN_REQUESTS_PER_ORGANIZER = 3;
/** Longest a single banner may run. */
export const MAX_BANNER_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-06-30" as the start (00:00) or end (23:59:59.999) of that UTC day; null when it is not a real date. */
export function dayBoundary(value: string, edge: "start" | "end"): Date | null {
  if (!DATE_ONLY.test(value)) return null;
  const date = new Date(`${value}T${edge === "start" ? "00:00:00.000" : "23:59:59.999"}Z`);
  if (Number.isNaN(date.getTime())) return null;
  // Reject rollovers such as 2026-02-31.
  return date.toISOString().slice(0, 10) === value ? date : null;
}

export interface BannerWindowInput {
  startsOn: string;
  endsOn: string;
  now?: Date;
  /** The event's own end; a banner for a finished event is pointless. */
  eventEndsAt?: Date | null;
}

/** Validates a requested run and returns the exact window, or a message for the organizer. */
export function bannerWindow(input: BannerWindowInput): { startsAt: Date; endsAt: Date } | { error: string } {
  const now = input.now ?? new Date();
  const startsAt = dayBoundary(input.startsOn, "start");
  const endsAt = dayBoundary(input.endsOn, "end");
  if (!startsAt || !endsAt) return { error: "Choose valid start and end dates." };
  const today = dayBoundary(now.toISOString().slice(0, 10), "start") as Date;
  if (startsAt.getTime() < today.getTime()) return { error: "The banner can't start in the past." };
  if (endsAt.getTime() < startsAt.getTime()) return { error: "The end date must be on or after the start date." };
  if (endsAt.getTime() - startsAt.getTime() > MAX_BANNER_DAYS * DAY_MS) return { error: `A banner can run for at most ${MAX_BANNER_DAYS} days.` };
  if (input.eventEndsAt && startsAt.getTime() > input.eventEndsAt.getTime()) return { error: "The banner would start after the event has ended." };
  if (input.eventEndsAt && endsAt.getTime() > input.eventEndsAt.getTime() + DAY_MS) return { error: "The banner can't run past the day the event ends." };
  return { startsAt, endsAt };
}

export interface BannerEvent {
  status: string;
  visibility: string;
  archivedAt: Date | null;
  endDate: Date | null;
}

/** An event can be promoted while it is published, public, not archived and not over. */
export function eventCanBePromoted(event: BannerEvent, now: Date = new Date()): boolean {
  if (event.status !== "PUBLISHED" || event.visibility !== "public" || event.archivedAt !== null) return false;
  return event.endDate === null || event.endDate.getTime() >= now.getTime();
}

/** Prisma filter for banners that should be on the homepage right now. */
export function liveBannerWhere(now: Date = new Date()): Prisma.HomepageBannerWhereInput {
  return {
    status: "APPROVED",
    startsAt: { lte: now },
    endsAt: { gt: now },
    event: { status: "PUBLISHED", visibility: "public", archivedAt: null },
  };
}

/** Prisma filter for requests that still count against an organizer's limit. */
export function openRequestWhere(organizerId: string, now: Date = new Date()): Prisma.HomepageBannerWhereInput {
  return { organizerId, OR: [{ status: "PENDING" }, { status: "APPROVED", endsAt: { gt: now } }] };
}
