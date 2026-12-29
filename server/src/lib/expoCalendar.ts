import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { localDay } from "./eventDays";
import { slugifyCategoryName } from "./eventMapping";

/**
 * The public expo calendar: exhibitions run on ExhibitTix together with expos that are not, which we only list
 * (dates, place, a link to their own website). An expo leaves the calendar the day after it ends.
 */

/** Most entries one calendar answer holds. Far above what India has in a year of trade shows we would list. */
const MAX_ENTRIES = 400;

export interface CalendarEntry {
  /** "event" is run on ExhibitTix and can be booked here; "listing" is information only. */
  kind: "event" | "listing";
  id: string;
  path: string;
  name: string;
  startDate: string;
  endDate: string;
  venue: string | null;
  city: string | null;
  category: { name: string; slug: string } | null;
}

/** Today in India as the UTC midnight that date-only columns are stored at. */
export function todayInIndia(now = new Date()): Date {
  return new Date(`${localDay(now, "Asia/Kolkata")}T00:00:00.000Z`);
}

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Listings the public may open: published, and not taken over by a live event of ours. */
export const publicListingWhere: Prisma.ExpoListingWhereInput = {
  status: "PUBLISHED",
  OR: [{ eventId: null }, { event: { isNot: { status: "PUBLISHED", visibility: "public", archivedAt: null } } }],
};

export async function calendarEntries(now = new Date()): Promise<CalendarEntry[]> {
  const today = todayInIndia(now);
  const category = { select: { name: true, slug: true } } as const;
  const [events, listings] = await Promise.all([
    prisma.event.findMany({
      where: {
        eventType: "EXHIBITION", status: "PUBLISHED", visibility: "public", archivedAt: null,
        startDate: { not: null },
        OR: [{ endDate: { gte: today } }, { endDate: null, startDate: { gte: today } }],
      },
      select: { id: true, title: true, startDate: true, endDate: true, venue: true, city: true, category },
      orderBy: { startDate: "asc" },
      take: MAX_ENTRIES,
    }),
    prisma.expoListing.findMany({
      where: { AND: [publicListingWhere, { endDate: { gte: today } }] },
      select: { id: true, slug: true, name: true, startDate: true, endDate: true, venue: true, city: true, category },
      orderBy: { startDate: "asc" },
      take: MAX_ENTRIES,
    }),
  ]);
  const entries: CalendarEntry[] = [
    ...events.map((e) => ({
      kind: "event" as const, id: e.id, path: `/event/${e.id}`, name: e.title, startDate: isoDay(e.startDate!), endDate: isoDay(e.endDate ?? e.startDate!),
      venue: e.venue, city: e.city, category: e.category,
    })),
    ...listings.map((l) => ({
      kind: "listing" as const, id: l.id, path: `/expo-calendar/${l.slug}`, name: l.name, startDate: isoDay(l.startDate), endDate: isoDay(l.endDate),
      venue: l.venue, city: l.city, category: l.category,
    })),
  ];
  return entries.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name)).slice(0, MAX_ENTRIES);
}

/** "sitex-surat-2027", then "-2", "-3" when taken. */
export async function freeListingSlug(name: string, city: string, startDate: Date): Promise<string> {
  const year = String(startDate.getUTCFullYear());
  const words = slugifyCategoryName(name).slice(0, 80).replace(/-+$/, "");
  const place = slugifyCategoryName(city);
  const base = [words, words.includes(place) ? "" : place, words.includes(year) ? "" : year].filter(Boolean).join("-") || `expo-${year}`;
  const taken = new Set((await prisma.expoListing.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } })).map((l) => l.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}
