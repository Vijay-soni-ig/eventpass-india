import { cityGuideFor } from "./cityGuides";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { slugifyCategoryName } from "./eventMapping";

/**
 * Search landing pages: /events/in/:city, /events/category/:category and
 * /events/in/:city/:category. Each is a real page with its own address, heading,
 * a few sentences of text and links to the neighbouring pages, so someone who
 * searches "tech events in Pune" can land on it. The visitor's browser and the
 * crawler page both get the same data and the same text from here.
 *
 * A page exists only for a city or category that has at least one upcoming public
 * event: an empty page would be thin content. City names in event data are free
 * text, so "Bangalore" and "Bengaluru" are one city when the cities table lists
 * the alias.
 */

const LIVE_EVENT = { status: "PUBLISHED", visibility: "public", archivedAt: null } as const;
const MAX_FACETS = 12;
const TOP_EVENTS = 24;
const MAX_SITEMAP_COMBINATIONS = 300;

export const citySlug = (name: string): string => slugifyCategoryName(name);

function upcomingWhere(): Prisma.EventWhereInput {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return { ...LIVE_EVENT, OR: [{ endDate: null }, { endDate: { gte: today } }] };
}

export interface LandingCity {
  name: string;
  slug: string;
  /** Every spelling an event may use for this city, for matching. */
  variants: string[];
  count: number;
}

/** Cities with upcoming events, with the spellings merged by the cities table (name and aliases) or, failing that, by slug. */
export async function listLandingCities(): Promise<LandingCity[]> {
  const [groups, known] = await Promise.all([
    prisma.event.groupBy({ by: ["city"], where: { ...upcomingWhere(), city: { not: null } }, _count: { _all: true }, orderBy: { city: "asc" }, take: 500 }),
    prisma.city.findMany({ where: { active: true }, select: { name: true, slug: true, aliases: true } }),
  ]);
  const bySpelling = new Map<string, { name: string; slug: string }>();
  for (const city of known) {
    for (const spelling of [city.name, ...city.aliases]) bySpelling.set(spelling.trim().toLowerCase(), { name: city.name, slug: city.slug });
  }
  const merged = new Map<string, LandingCity>();
  for (const group of groups) {
    const spelling = group.city?.trim();
    if (!spelling) continue;
    const match = bySpelling.get(spelling.toLowerCase()) ?? { name: spelling, slug: citySlug(spelling) };
    if (!match.slug) continue;
    const entry = merged.get(match.slug) ?? { name: match.name, slug: match.slug, variants: [match.name], count: 0 };
    if (!entry.variants.some((variant) => variant.toLowerCase() === spelling.toLowerCase())) entry.variants.push(spelling);
    entry.count += group._count._all;
    merged.set(match.slug, entry);
  }
  return [...merged.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface LandingCategory { id: string; name: string; slug: string; description: string | null }

async function listCategoriesWithEvents(where: Prisma.EventWhereInput) {
  const groups = await prisma.event.groupBy({ by: ["categoryId"], where: { ...where, categoryId: { not: null } }, _count: { _all: true } });
  const ids = groups.map((group) => group.categoryId).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return [];
  const categories = await prisma.eventCategory.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, name: true, slug: true, description: true } });
  const counts = new Map(groups.map((group) => [group.categoryId, group._count._all]));
  return categories
    .map((category) => ({ ...category, count: counts.get(category.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface LandingFacet { name: string; slug: string; count: number }

/** The busiest cities and categories, for the "browse by" links on the events page. */
export async function listLandingLinks(): Promise<{ cities: LandingFacet[]; categories: LandingFacet[] }> {
  const [cities, categories] = await Promise.all([listLandingCities(), listCategoriesWithEvents(upcomingWhere())]);
  return {
    cities: cities.slice(0, MAX_FACETS).map((city) => ({ name: city.name, slug: city.slug, count: city.count })),
    categories: categories.slice(0, MAX_FACETS).map((category) => ({ name: category.name, slug: category.slug, count: category.count })),
  };
}

export interface LandingPage {
  kind: "city" | "category" | "city-category";
  path: string;
  city: { name: string; slug: string } | null;
  category: { id: string; name: string; slug: string } | null;
  total: number;
  nextEvent: { title: string; startDate: string | null } | null;
  /** The first events by date, for the crawler page and the structured data. */
  topEvents: LandingEvent[];
  /** Categories to browse from here (within the city), or cities (for a category page). */
  categories: LandingFacet[];
  cities: LandingFacet[];
  copy: LandingCopy;
}

/** What an event card needs, plus the two facts the route uses to price it. */
export interface LandingEvent {
  id: string;
  title: string;
  eventType: string;
  coverImageUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  venue: string | null;
  city: string | null;
  attendanceMode: string;
  category: { name: string } | null;
  organizer: { name: string };
  exhibitionId: string | null;
  ticketing: boolean;
}

export interface LandingCopy {
  title: string;
  heading: string;
  description: string;
  intro: string[];
  faqs: Array<{ question: string; answer: string }>;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function dateText(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function landingCopy(input: { cityName: string | null; categoryName: string | null; total: number; nextEvent: { title: string; startDate: string | null } | null; categories: LandingFacet[]; cities: LandingFacet[] }): LandingCopy {
  const { cityName, categoryName, total, nextEvent } = input;
  const subject = categoryName ? `${categoryName} events` : "events";
  const place = cityName ? ` in ${cityName}` : " across India";
  const heading = `${categoryName ? `${categoryName} events` : "Events"}${cityName ? ` in ${cityName}` : " in India"}`;
  const title = `${heading}: dates and tickets | ExhibitTix`;
  const next = nextEvent ? `The next one is ${nextEvent.title}${nextEvent.startDate ? ` on ${dateText(nextEvent.startDate)}` : ""}.` : "";
  const topCategories = input.categories.slice(0, 4).map((category) => category.name);
  const topCities = input.cities.slice(0, 4).map((city) => city.name);

  const intro = [
    `${plural(total, "upcoming " + subject.replace(/s$/, ""), "upcoming " + subject)} ${total === 1 ? "is" : "are"} listed${place} on ExhibitTix. ${next}`.trim(),
    cityName && !categoryName && topCategories.length > 0
      ? `People in ${cityName} are going to ${joinNames(topCategories)}. Browse them by date, check ticket prices and book online, with your ticket delivered to your phone and your email.`
      : categoryName && !cityName && topCities.length > 0
        ? `You will find ${categoryName.toLowerCase()} events in ${joinNames(topCities)} and more. Pick a city to narrow the list, compare dates and ticket prices, and book online.`
        : `Compare dates and ticket prices, see where each event is held and book online. Your ticket is delivered to your phone and your email.`,
  ];

  // City pages (not city + category) also get a short, original note on where events are held.
  const guide = !categoryName ? cityGuideFor(cityName) : null;
  if (guide) intro.push(...guide.paragraphs);

  const faqs: LandingCopy["faqs"] = [
    {
      question: `How many ${subject} are coming up${place}?`,
      answer: total === 0 ? `There are none listed right now. Check back soon, or browse all events.` : `There ${total === 1 ? "is" : "are"} ${plural(total, "upcoming " + subject.replace(/s$/, ""), "upcoming " + subject)} listed${place} on ExhibitTix today. ${next}`.trim(),
    },
    {
      question: `How do I book tickets for ${subject}${place}?`,
      answer: `Open an event, choose your tickets and check out. Free events need only your details. Paid tickets are paid online, and your ticket with its QR code arrives by email and in My Tickets.`,
    },
  ];
  if (cityName && !categoryName && topCategories.length > 0) {
    faqs.push({ question: `What kinds of events are there in ${cityName}?`, answer: `Right now ${cityName} has ${joinNames(topCategories)} events, among others.` });
  }
  if (categoryName && !cityName && topCities.length > 0) {
    faqs.push({ question: `Where can I find ${categoryName.toLowerCase()} events?`, answer: `Currently in ${joinNames(topCities)}, and more cities as organizers add events.` });
  }

  if (guide && cityName) faqs.push({ question: `Where are events in ${cityName} usually held?`, answer: `Fairs, expos and conferences in ${cityName} are commonly held at ${joinNames(guide.venues)}. Check the venue line on each event, because venues vary.` });

  return {
    title,
    heading,
    description: `${total > 0 ? `${plural(total, "upcoming " + subject.replace(/s$/, ""), "upcoming " + subject)}` : `Upcoming ${subject}`}${place}. ${next} Compare dates and prices and book tickets on ExhibitTix.`.replace(/\s+/g, " ").trim().slice(0, 300),
    intro,
    faqs,
  };
}

/** The page for a city and/or category slug, or null when the slug is unknown or nothing is on there any more. */
export async function loadLandingPage(citySlugValue: string | null, categorySlugValue: string | null): Promise<LandingPage | null> {
  if (!citySlugValue && !categorySlugValue) return null;
  const cities = await listLandingCities();
  const city = citySlugValue ? cities.find((candidate) => candidate.slug === citySlugValue) ?? null : null;
  if (citySlugValue && !city) return null;
  const category = categorySlugValue
    ? await prisma.eventCategory.findFirst({ where: { slug: categorySlugValue, active: true }, select: { id: true, name: true, slug: true, description: true } })
    : null;
  if (categorySlugValue && !category) return null;

  const base = upcomingWhere();
  const cityClause: Prisma.EventWhereInput = city ? { OR: city.variants.map((variant) => ({ city: { equals: variant, mode: "insensitive" as const } })) } : {};
  const where: Prisma.EventWhereInput = { AND: [base, cityClause, category ? { categoryId: category.id } : {}] };

  const [total, firstEvents] = await Promise.all([
    prisma.event.count({ where }),
    prisma.event.findMany({ where, orderBy: [{ startDate: "asc" }, { createdAt: "asc" }], take: TOP_EVENTS, select: { id: true, title: true, eventType: true, coverImageUrl: true, startDate: true, endDate: true, venue: true, city: true, attendanceMode: true, category: { select: { name: true } }, organizer: { select: { name: true } }, exhibition: { select: { id: true } }, moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } } } }),
  ]);
  if (total === 0) return null;
  const next = firstEvents[0] ?? null;

  // Neighbouring pages: the categories on a city page, the cities on a category page.
  const categories = !category
    ? (await listCategoriesWithEvents({ AND: [base, cityClause] })).slice(0, MAX_FACETS).map((item) => ({ name: item.name, slug: item.slug, count: item.count }))
    : [];
  const otherCities = !city
    ? await Promise.all(cities.slice(0, MAX_FACETS * 2).map(async (candidate) => ({
        name: candidate.name,
        slug: candidate.slug,
        count: await prisma.event.count({ where: { AND: [base, { OR: candidate.variants.map((variant) => ({ city: { equals: variant, mode: "insensitive" as const } })) }, category ? { categoryId: category.id } : {}] } }),
      })))
    : [];
  const cityFacets = otherCities.filter((item) => item.count > 0).sort((a, b) => b.count - a.count).slice(0, MAX_FACETS);

  const nextEvent = next ? { title: next.title, startDate: next.startDate ? next.startDate.toISOString().slice(0, 10) : null } : null;
  const copy = landingCopy({ cityName: city?.name ?? null, categoryName: category?.name ?? null, total, nextEvent, categories, cities: cityFacets });
  return {
    kind: city && category ? "city-category" : city ? "city" : "category",
    path: landingPath(city?.slug ?? null, category?.slug ?? null),
    city: city ? { name: city.name, slug: city.slug } : null,
    category: category ? { id: category.id, name: category.name, slug: category.slug } : null,
    total,
    nextEvent,
    topEvents: firstEvents.map((event) => ({
      id: event.id,
      title: event.title,
      eventType: event.eventType,
      coverImageUrl: event.coverImageUrl,
      startDate: event.startDate ? event.startDate.toISOString().slice(0, 10) : null,
      endDate: event.endDate ? event.endDate.toISOString().slice(0, 10) : null,
      venue: event.venue,
      city: event.city,
      attendanceMode: event.attendanceMode,
      category: event.category,
      organizer: event.organizer,
      exhibitionId: event.exhibition?.id ?? null,
      ticketing: event.moduleEnablements.length > 0,
    })),
    categories,
    cities: cityFacets,
    copy,
  };
}

export function landingPath(city: string | null, category: string | null): string {
  if (city && category) return `/events/in/${encodeURIComponent(city)}/${encodeURIComponent(category)}`;
  if (city) return `/events/in/${encodeURIComponent(city)}`;
  return `/events/category/${encodeURIComponent(category ?? "")}`;
}

/** Every landing page worth listing in the sitemap: a page per city and per category, and the busiest city and category pairs. */
export async function listLandingPaths(): Promise<string[]> {
  const cities = await listLandingCities();
  const now = upcomingWhere();
  const categoryGroups = await prisma.event.groupBy({ by: ["categoryId"], where: { ...now, categoryId: { not: null } }, _count: { _all: true } });
  const categoryRows = await prisma.eventCategory.findMany({ where: { id: { in: categoryGroups.map((group) => group.categoryId).filter((id): id is string => Boolean(id)) }, active: true }, select: { id: true, slug: true } });

  const paths = [
    ...cities.map((city) => landingPath(city.slug, null)),
    ...categoryRows.map((category) => landingPath(null, category.slug)),
  ];

  const pairs: Array<{ path: string; count: number }> = [];
  for (const city of cities.slice(0, 40)) {
    const cityCategories = await listCategoriesWithEvents({ AND: [now, { OR: city.variants.map((variant) => ({ city: { equals: variant, mode: "insensitive" as const } })) }] });
    for (const category of cityCategories) pairs.push({ path: landingPath(city.slug, category.slug), count: category.count });
  }
  pairs.sort((a, b) => b.count - a.count);
  return [...paths, ...pairs.slice(0, MAX_SITEMAP_COMBINATIONS).map((pair) => pair.path)];
}
