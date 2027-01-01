import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { localDay } from "./eventDays";
import { PUBLIC_EVENT_STATUSES } from "./eventLifecycle";
import { PUBLIC_RATING_MIN, publicFirstName } from "./eventFeedback";
import { listedBusinessWhere } from "./listedBusiness";

/**
 * The numbers and names behind the home page's sections. Everything is counted from real events, tickets, saves,
 * exhibitors and answers, and each section comes back empty until it has enough to be worth showing, so the page never
 * has to pad itself out.
 */
const ZONE = "Asia/Kolkata";
const DAY_MS = 86_400_000;

export const DAY_COUNT = 12;
/** "Pick a day" needs this many different events in the twelve days. */
export const DAYS_MIN_EVENTS = 3;
export const TOP_SIZE = 5;
/** An event joins the Top 5 only when this many people saved, answered or booked it in the last seven days. */
export const TOP_MIN_PEOPLE = 3;
export const BRANDS_MIN = 3;
export const BRANDS_SIZE = 5;
export const REVIEWS_SIZE = 3;
/** Shown as large quotes, so only comments short enough to read whole. */
export const REVIEW_MAX_LENGTH = 180;

/** Midnight UTC of today's calendar day in India: how event days are stored. */
export function indiaToday(now: Date = new Date()): Date {
  return new Date(`${localDay(now, ZONE)}T00:00:00.000Z`);
}

export function openEventWhere(today: Date): Prisma.EventWhereInput {
  return {
    status: "PUBLISHED",
    visibility: "public",
    archivedAt: null,
    OR: [{ endDate: { gte: today } }, { endDate: null, startDate: { gte: today } }, { endDate: null, startDate: null }],
  };
}

const inCity = (city: string | null): Prisma.EventWhereInput => (city ? { city: { equals: city, mode: "insensitive" } } : {});

export interface HomeCategory { id: string; name: string; slug: string; count: number }

/** Categories that have something on, most events first. */
async function categories(today: Date, city: string | null = null, limit = 6): Promise<HomeCategory[]> {
  const groups = await prisma.event.groupBy({ by: ["categoryId"], where: { AND: [openEventWhere(today), inCity(city), { categoryId: { not: null } }] }, _count: { _all: true } });
  if (groups.length === 0) return [];
  const rows = await prisma.eventCategory.findMany({
    where: { id: { in: groups.map((g) => g.categoryId!) }, active: true, parentCategoryId: null },
    select: { id: true, name: true, slug: true, sortOrder: true },
  });
  const counts = new Map(groups.map((g) => [g.categoryId, g._count._all]));
  return rows
    .map((row) => ({ ...row, count: counts.get(row.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ sortOrder: _order, ...row }) => row);
}

/** The same list for the events page: one city or all of India, and not cut short. */
export const categoriesWithEvents = (city: string | null, now: Date = new Date()) => categories(indiaToday(now), city, 50);

export interface HomeDay { date: string; count: number }

/** How many events are on, on each of the days: an event counts on every day it runs. Pure, so the rule has its own test. */
export function countPerDay(events: Array<{ startDate: Date | null; endDate: Date | null }>, today: Date): HomeDay[] {
  return Array.from({ length: DAY_COUNT }, (_, i) => {
    const day = today.getTime() + i * DAY_MS;
    const count = events.filter((e) => e.startDate && e.startDate.getTime() <= day && (e.endDate ?? e.startDate).getTime() >= day).length;
    return { date: new Date(day).toISOString().slice(0, 10), count };
  });
}

async function days(today: Date, city: string | null): Promise<{ city: string | null; items: HomeDay[] }> {
  const last = new Date(today.getTime() + (DAY_COUNT - 1) * DAY_MS);
  const find = (place: string | null) => prisma.event.findMany({
    where: { AND: [openEventWhere(today), inCity(place), { startDate: { lte: last } }] },
    select: { startDate: true, endDate: true },
  });
  let place = city;
  let events = city ? await find(city) : [];
  if (events.length < DAYS_MIN_EVENTS) {
    place = null;
    events = await find(null);
  }
  return events.length < DAYS_MIN_EVENTS ? { city: null, items: [] } : { city: place, items: countPerDay(events, today) };
}

const CARD = { id: true, title: true, startDate: true, endDate: true, venue: true, city: true, coverImageUrl: true, category: { select: { name: true } } } as const;
export type HomeEventCard = Prisma.EventGetPayload<{ select: typeof CARD }>;

/**
 * The five events most people saved, answered "interested" or "going" to, or booked in the last seven days. One person
 * counts once per event however many of those they did. A city without five of its own shows India's five.
 */
async function topFive(today: Date, now: Date, city: string | null): Promise<{ city: string | null; events: HomeEventCard[] }> {
  const since = new Date(now.getTime() - 7 * DAY_MS);
  const event = openEventWhere(today);
  const [saves, answers, tickets, registrations] = await Promise.all([
    prisma.savedExhibition.findMany({ where: { createdAt: { gte: since }, exhibition: { event: { is: event } } }, select: { userId: true, exhibition: { select: { eventId: true } } } }),
    prisma.eventInterest.findMany({ where: { createdAt: { gte: since }, choice: { not: "NOT_FOR_ME" }, event }, select: { userId: true, eventId: true } }),
    prisma.eventTicket.findMany({ where: { issuedAt: { gte: since }, status: { notIn: ["CANCELLED", "REFUNDED"] }, event }, select: { userId: true, eventId: true } }),
    prisma.eventRegistration.findMany({ where: { registeredAt: { gte: since }, status: "CONFIRMED", event }, select: { id: true, userId: true, eventId: true } }),
  ]);
  const people = new Map<string, Set<string>>();
  const add = (eventId: string | null, person: string) => {
    if (!eventId) return;
    const set = people.get(eventId) ?? new Set<string>();
    set.add(person);
    people.set(eventId, set);
  };
  for (const row of saves) add(row.exhibition.eventId, row.userId);
  for (const row of answers) add(row.eventId, row.userId);
  for (const row of tickets) add(row.eventId, row.userId);
  for (const row of registrations) add(row.eventId, row.userId ?? row.id);
  const ranked = [...people].filter(([, set]) => set.size >= TOP_MIN_PEOPLE).sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0])).map(([id]) => id);
  if (ranked.length < TOP_SIZE) return { city: null, events: [] };
  const rows = await prisma.event.findMany({ where: { id: { in: ranked } }, select: CARD });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const all = ranked.map((id) => byId.get(id)).filter((row): row is HomeEventCard => Boolean(row));
  const local = city ? all.filter((row) => row.city?.trim().toLowerCase() === city.toLowerCase()) : [];
  return local.length >= TOP_SIZE ? { city, events: local.slice(0, TOP_SIZE) } : { city: null, events: all.slice(0, TOP_SIZE) };
}

export interface HomeBrand { id: string; name: string; logoUrl: string | null; line: string | null; place: string | null; event: { id: string; title: string } }

/** Exhibitors with a paid stall at a coming event, who chose to be in the public directory. Soonest event first, one card each. */
async function brands(today: Date, city: string | null): Promise<HomeBrand[]> {
  const rows = await prisma.exhibitionExhibitor.findMany({
    where: { status: "confirmed", business: listedBusinessWhere, stalls: { some: { status: "sold" } }, exhibition: { event: { is: { AND: [openEventWhere(today), { startDate: { not: null } }] } } } },
    orderBy: [{ exhibition: { startDate: "asc" } }, { id: "asc" }],
    take: 60,
    select: {
      business: { select: { id: true, companyName: true, logoUrl: true, directoryTagline: true, products: true, businessType: true } },
      stalls: {
        where: { status: "sold" },
        orderBy: { code: "asc" },
        take: 1,
        select: { code: true, floorPlanObjects: { where: { floorPlan: { status: "published" } }, take: 1, select: { floorPlan: { select: { hall: { select: { name: true } } } } } } },
      },
      exhibition: { select: { event: { select: { id: true, title: true, city: true } } } },
    },
  });
  const local = (row: (typeof rows)[number]) => (city && row.exhibition.event?.city?.trim().toLowerCase() === city.toLowerCase() ? 0 : 1);
  const seen = new Set<string>();
  const out: HomeBrand[] = [];
  for (const row of [...rows].sort((a, b) => local(a) - local(b))) {
    const business = row.business;
    if (!business?.companyName || !row.exhibition.event || seen.has(business.id)) continue;
    seen.add(business.id);
    const stall = row.stalls[0];
    const hall = stall?.floorPlanObjects[0]?.floorPlan.hall.name;
    out.push({
      id: business.id,
      name: business.companyName,
      logoUrl: business.logoUrl,
      line: business.directoryTagline?.trim() || business.products?.split(",")[0]?.trim() || business.businessType,
      place: stall?.code ? [hall, `Stall ${stall.code}`].filter(Boolean).join(", ") : null,
      event: { id: row.exhibition.event.id, title: row.exhibition.event.title },
    });
    if (out.length === BRANDS_SIZE) break;
  }
  return out.length < BRANDS_MIN ? [] : out;
}

export interface HomeReview {
  id: string; rating: number; comment: string; name: string | null;
  event: { id: string; title: string; coverImageUrl: string | null; category: string | null };
  /** The same organizer's next event, so a good review leads somewhere. */
  next: { id: string; startDate: Date } | null;
}
export interface HomeReviews { average: number; count: number; bars: Array<{ stars: number; percent: number }>; quotes: HomeReview[] }

/**
 * Comments the organizers picked for the public, from people whose attendance was checked before they could answer, plus
 * the score over every answer to events that show their rating (good and bad alike). Null until there are three quotes
 * from three events and a score.
 */
async function reviews(today: Date): Promise<HomeReviews | null> {
  const publicEvent: Prisma.EventWhereInput = { visibility: "public", archivedAt: null, status: { in: [...PUBLIC_EVENT_STATUSES] } };
  const [groups, rows] = await Promise.all([
    prisma.eventFeedback.groupBy({ by: ["eventId", "rating"], where: { event: { ...publicEvent, ratingPublic: true } }, _count: { _all: true } }),
    prisma.eventFeedback.findMany({
      where: { featuredAt: { not: null }, removedAt: null, comment: { not: null }, rating: { gte: 4 }, event: publicEvent },
      orderBy: { featuredAt: "desc" },
      take: 60,
      select: { id: true, rating: true, comment: true, user: { select: { fullName: true } }, event: { select: { id: true, title: true, coverImageUrl: true, organizerId: true, category: { select: { name: true } } } } },
    }),
  ]);
  const perEvent = new Map<string, number>();
  for (const g of groups) perEvent.set(g.eventId, (perEvent.get(g.eventId) ?? 0) + g._count._all);
  const stars = new Map<number, number>();
  for (const g of groups) if ((perEvent.get(g.eventId) ?? 0) >= PUBLIC_RATING_MIN) stars.set(g.rating, (stars.get(g.rating) ?? 0) + g._count._all);
  const count = [...stars.values()].reduce((sum, n) => sum + n, 0);

  const seen = new Set<string>();
  const picked = rows.filter((row) => {
    const text = row.comment?.trim() ?? "";
    if (!text || text.length > REVIEW_MAX_LENGTH || seen.has(row.event.id)) return false;
    seen.add(row.event.id);
    return true;
  }).slice(0, REVIEWS_SIZE);
  if (count === 0 || picked.length < REVIEWS_SIZE) return null;

  const upcoming = await prisma.event.findMany({
    where: { AND: [openEventWhere(today), { organizerId: { in: picked.map((row) => row.event.organizerId) }, startDate: { gte: today } }] },
    orderBy: { startDate: "asc" },
    select: { id: true, organizerId: true, startDate: true },
  });
  const total = [...stars].reduce((sum, [rating, n]) => sum + rating * n, 0);
  return {
    average: Math.round((total / count) * 10) / 10,
    count,
    bars: [5, 4, 3, 2, 1].map((n) => ({ stars: n, percent: Math.round(((stars.get(n) ?? 0) / count) * 100) })),
    quotes: picked.map((row) => {
      const next = upcoming.find((e) => e.organizerId === row.event.organizerId);
      return {
        id: row.id,
        rating: row.rating,
        comment: row.comment!.trim(),
        name: publicFirstName(row.user.fullName),
        event: { id: row.event.id, title: row.event.title, coverImageUrl: row.event.coverImageUrl, category: row.event.category?.name ?? null },
        next: next?.startDate ? { id: next.id, startDate: next.startDate } : null,
      };
    }),
  };
}

export async function homeSections(city: string | null, now: Date = new Date()) {
  const today = indiaToday(now);
  const [categoryList, dayList, top, brandList, reviewList] = await Promise.all([categories(today), days(today, city), topFive(today, now, city), brands(today, city), reviews(today)]);
  return { categories: categoryList, days: dayList, top, brands: brandList, reviews: reviewList };
}
