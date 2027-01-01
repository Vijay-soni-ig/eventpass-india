import { publicPass } from "../lib/expoPass";
import { commonProducts } from "../lib/commonProducts";
import { listGroupTiers } from "../lib/groupDiscounts";
import { listCheckoutQuestions } from "../lib/eventCheckoutQuestions";
import { isWithinSaleWindow } from "../lib/eventTicketHolds";
import { Router, type Request } from "express";
import type { Prisma } from "@prisma/client";
import { notHeldWhere } from "../lib/stallHolds";
import { MAX_LIVE_BANNERS, liveBannerWhere } from "../lib/homepageBanners";
import { liveFeaturedWhere } from "../lib/featuredSettlement";
import { MAX_FEATURED_FIRST, featuredTurn } from "../lib/featuredPacks";
import { audiencesOverlap, normalizeCity } from "../lib/bannerSlots";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { organizerPublicRating, organizerPublicRatings, publicRatings, publicTestimonials, type PublicRating } from "../lib/eventFeedback";
import { publicExhibitionExists } from "../lib/publicExhibition";
import { getStallSummaries, getStallTypeSummary } from "../lib/stallSummary";
import { getTicketInventoryUsage } from "../lib/ticketInventory";
import { sortByPopularity, sortByPrice, sortByRating } from "../lib/publicEventSort";
import { eventListRateLimit, eventPageRateLimit, publicReadRateLimit, publicSearchRateLimit, bannerClickRateLimit, mapViewRateLimit, seatMapRateLimit, seatStateRateLimit } from "../middleware/rateLimit";
import { getPublishedFloorPlan, getPublishedFloorPlans } from "../lib/floorPlanQueries";
import { releaseExpiredReservations } from "../lib/stallReservationExpiry";
import { getExchangeRates } from "../lib/exchangeRates";
import { groupSeatState, publicSeatMap, publicSeatState } from "../lib/publicSeatMap";
import { openGroupId } from "../lib/seatGroups";
import { indiaToday, openEventWhere } from "../lib/homeSections";
import { eventHasEnded, PUBLIC_EVENT_STATUSES, startOfUtcDay } from "../lib/eventLifecycle";
import { checkoutPaymentOptions } from "../lib/directPayments";
import { canTakePaidOrders } from "../lib/paymentAccounts";
import { showsMadeWithBadge } from "../lib/entitlementService";

const router = Router();

// Phase 22.5 — this endpoint is INTENTIONALLY kept narrow, not consolidated
// into GET /discover: its only remaining consumer is the homepage's small
// teaser sections (src/pages/Index.tsx, which slices the result to its top
// 4-6 items and does its own trivial category-tab filter on that already-
// small set). It takes no query parameters and has no filtering/sorting/
// pagination logic of its own to duplicate — "one discovery engine" refers
// to eliminating ExhibitionListing.tsx's client-side search/filter/sort
// (now migrated to GET /discover, see below), not to merging every fixed
// list query in the app into the paginated search contract. If a future
// consumer needs search/filter/pagination here, it should call GET
// /discover instead of this endpoint growing new parameters.
// Indicative INR exchange rates for the display-only "approximate price" feature. Public and
// cacheable; never used for charging. Falls back to built-in rates if the provider is down.
router.get("/exchange-rates", eventPageRateLimit, async (_req, res) => {
  res.set("Cache-Control", "public, max-age=3600");
  res.json(await getExchangeRates());
});

// Replacement text for a legal page, if a Super Admin wrote one. body null = show the built-in page.
const SITE_PAGE_SLUGS = ["terms", "privacy", "refund-policy"];
router.get("/site-pages/:slug", publicReadRateLimit, async (req, res) => {
  if (!SITE_PAGE_SLUGS.includes(req.params.slug)) return res.status(404).json({ error: "Page not found" });
  const page = await prisma.sitePage.findUnique({ where: { slug: req.params.slug }, select: { body: true, updatedAt: true } });
  res.set("Cache-Control", "public, max-age=10");
  res.json({ body: page?.body ?? null, updatedAt: page?.updatedAt ?? null });
});

// Public, read-only contact details managed by a Super Admin (Platform Settings).
// Only the contact/legal-contact fields are exposed — never the rest of the settings row.
// A null/empty value means "not published": callers must show nothing for it.
router.get("/site-contact", eventPageRateLimit, async (_req, res) => {
  const settings = await prisma.platformSettings.findUnique({
    where: { id: "singleton" },
    select: {
      supportEmail: true,
      supportPhone: true,
      supportHours: true,
      supportAddress: true,
      grievanceOfficerName: true,
      grievanceOfficerEmail: true,
    },
  });
  res.json({
    contact: {
      supportEmail: settings?.supportEmail?.trim() || null,
      supportPhone: settings?.supportPhone?.trim() || null,
      supportHours: settings?.supportHours?.trim() || null,
      supportAddress: settings?.supportAddress?.trim() || null,
      grievanceOfficerName: settings?.grievanceOfficerName?.trim() || null,
      grievanceOfficerEmail: settings?.grievanceOfficerEmail?.trim() || null,
    },
  });
});

router.get("/exhibitions", publicReadRateLimit, async (_req, res) => {
  // 001E-7 final public legacy-read audit: Event is canonical for the
  // homepage's universal identity/lifecycle fields. The linked Exhibition
  // remains only as the compatibility payload because Index.tsx and
  // ExhibitionCard still consume the legacy Exhibition contract.
  const events = await prisma.event.findMany({
    where: {
      status: "PUBLISHED",
      visibility: "public",
      archivedAt: null,
      exhibition: { status: "live", visibility: "public" },
    },
    select: {
      id: true,
      title: true,
      description: true,
      venue: true,
      city: true,
      startDate: true,
      endDate: true,
      coverImageUrl: true,
      createdAt: true,
      organizer: { select: { id: true, name: true, slug: true, logoUrl: true, kycStatus: true } },
      category: { select: { id: true, name: true, slug: true } },
      exhibition: {
        select: {
          id: true,
          ownerId: true,
          name: true,
          category: true,
          description: true,
          venue: true,
          city: true,
          startDate: true,
          endDate: true,
          coverImageUrl: true,
          floorPlanUrl: true,
          status: true,
          visibility: true,
          refundPolicy: true,
          terms: true,
          createdAt: true,
          updatedAt: true,
          ticketTypes: { where: { visible: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  const exhibitions = events
    .filter((event): event is typeof event & { exhibition: NonNullable<typeof event.exhibition> } => Boolean(event.exhibition))
    .map((event) => ({
      ...event.exhibition,
      category: event.category,
      // Event is the source of truth for universal fields; preserve the
      // Exhibition response shape only for the legacy homepage consumer.
      name: event.title,
      description: event.description,
      venue: event.venue,
      city: event.city,
      startDate: event.startDate,
      endDate: event.endDate,
      coverImageUrl: event.coverImageUrl,
      organizer: event.organizer,
      eventId: event.id,
    }));

  // ownerId is the organizer user's internal account id; the public page never needs it.
  res.json({ exhibitions: exhibitions.map(({ ownerId: _ownerId, ...publicExhibition }) => publicExhibition) });
});

// Phase 21C (P2-3): the frontend's "Sold Out" state must reflect actual
// remaining stock (quantity - still-consuming bookings), never the raw
// total allotment — see routes/bookings.ts's assertTicketTypeHasStock for
// the matching server-side enforcement this display value must agree with.
async function withRemainingStock<T extends { id: string; quantity: number }>(
  ticketTypes: T[],
  eventId?: string,
): Promise<(T & { remaining: number; eventTicketTypeId: string | null })[]> {
  if (ticketTypes.length === 0) return [];
  const mappings = eventId
    ? await prisma.eventTicketType.findMany({
        where: {
          eventId,
          legacyTicketTypeId: { in: ticketTypes.map((ticket) => ticket.id) },
        },
        select: { id: true, legacyTicketTypeId: true },
      })
    : [];
  const eventTicketTypeByLegacyId = new Map(
    mappings.map((mapping) => [mapping.legacyTicketTypeId!, mapping.id]),
  );
  const now = new Date();
  return Promise.all(ticketTypes.map(async (ticket) => {
    const eventTicketTypeId = eventTicketTypeByLegacyId.get(ticket.id) ?? null;
    const usage = await getTicketInventoryUsage(prisma, {
      legacyTicketTypeId: ticket.id,
      eventTicketTypeId: eventTicketTypeId ?? undefined,
    }, now);
    return {
      ...ticket,
      remaining: Math.max(0, ticket.quantity - usage.totalConsumedQuantity),
      eventTicketTypeId,
    };
  }));
}

router.get("/events/:id/participants", eventPageRateLimit, async (req, res) => {
  const event = await prisma.event.findFirst({
    where: { id: req.params.id, status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public", archivedAt: null },
    select: {
      id: true,
      moduleEnablements: {
        where: { moduleType: { in: ["PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"] }, enabled: true },
        select: { moduleType: true },
      },
    },
  });
  if (!event || event.moduleEnablements.length === 0) return res.status(404).json({ error: "Event not found" });

  const participantTypes: Array<"SPEAKER" | "SPONSOR" | "VENDOR" | "PARTNER" | "CUSTOM"> =
    event.moduleEnablements.flatMap((module) => {
      switch (module.moduleType) {
        // PARTICIPANTS is the generic/custom directory; specialized participant
        // types remain gated by their own modules even when it is enabled.
        case "PARTICIPANTS": return ["CUSTOM"];
        case "SPEAKERS": return ["SPEAKER"];
        case "SPONSORS": return ["SPONSOR"];
        case "PARTNERS": return ["PARTNER"];
        case "VENDORS": return ["VENDOR"];
        default: return [];
      }
    });

  const search = req.query.q ? String(req.query.q).trim() : "";
  const requestedType = req.query.type ? String(req.query.type).trim().toUpperCase() : undefined;
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 24);
  const sort = String(req.query.sort ?? "featured");
  const allowedTypes = ["SPEAKER", "SPONSOR", "VENDOR", "PARTNER", "CUSTOM"] as const;
  const allowedSorts = ["featured", "name", "organization", "newest"] as const;

  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return res.status(400).json({ error: "page must be >= 1 and limit must be 1-100" });
  }
  if (requestedType && (!allowedTypes.includes(requestedType as typeof allowedTypes[number]) ||
      (participantTypes && !participantTypes.includes(requestedType as typeof participantTypes[number])))) {
    return res.status(400).json({ error: "Invalid participant type" });
  }
  if (!allowedSorts.includes(sort as typeof allowedSorts[number])) {
    return res.status(400).json({ error: "Invalid sort" });
  }

  const where = {
    eventId: event.id,
    status: "ACTIVE" as const,
    isPublic: true,
    archivedAt: null,
    participantType: requestedType
      ? requestedType as typeof allowedTypes[number]
      : participantTypes
        ? { in: participantTypes }
        : { not: "STAFF" as const },
    ...(search ? {
      OR: [
        { name: { contains: search, mode: "insensitive" as const } },
        { title: { contains: search, mode: "insensitive" as const } },
        { organization: { contains: search, mode: "insensitive" as const } },
        { bio: { contains: search, mode: "insensitive" as const } },
      ],
    } : {}),
  };

  const orderBy = sort === "name"
    ? [{ name: "asc" as const }, { id: "asc" as const }]
    : sort === "organization"
      ? [{ organization: "asc" as const }, { name: "asc" as const }]
      : sort === "newest"
        ? [{ createdAt: "desc" as const }, { id: "desc" as const }]
        : [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }, { id: "asc" as const }];

  const [participants, total] = await Promise.all([
    prisma.eventParticipant.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        participantType: true,
        customType: true,
        name: true,
        title: true,
        organization: true,
        bio: true,
        photoUrl: true,
        sortOrder: true,
      },
    }),
    prisma.eventParticipant.count({ where }),
  ]);

  res.json({ participants, total, page, pageSize: limit, hasNextPage: page * limit < total });
});

// -------- Homepage --------

// The slider: approved (and paid) banners inside their window whose event is still public, in position order. A banner
// aimed at one city shows only to visitors who picked that city. The organizer chose the picture and the event; the name,
// day, place and price beside it are read from the event itself. A banner that was paid for is marked sponsored so the page can say so.
const BANNER_EVENT_SELECT = {
  id: true, title: true, startDate: true, endDate: true, venue: true, city: true,
  exhibition: { select: { id: true } },
  moduleEnablements: { where: { moduleType: "TICKETING" as const, enabled: true }, select: { id: true } },
} satisfies Prisma.EventSelect;
router.get("/home/banners", publicReadRateLimit, async (req, res) => {
  const city = normalizeCity(typeof req.query.city === "string" ? req.query.city : null);
  const rows = await prisma.homepageBanner.findMany({
    where: liveBannerWhere(),
    orderBy: [{ slot: { sort: "asc", nulls: "last" } }, { sortOrder: "asc" }, { startsAt: "asc" }],
    take: 50,
    select: { id: true, imageUrl: true, altText: true, slot: true, targetCity: true, paidAt: true, event: { select: BANNER_EVENT_SELECT } },
  });
  const banners = rows.filter((b) => b.targetCity === null || (city !== null && audiencesOverlap(b.targetCity, city))).slice(0, MAX_LIVE_BANNERS);
  const prices = await getPublicTicketSummaries(banners.filter((b) => b.event.moduleEnablements.length > 0).map((b) => ({ id: b.event.id, exhibitionId: b.event.exhibition?.id ?? null })));
  res.set("Cache-Control", "public, max-age=60");
  res.json({
    banners: banners.map((b) => ({
      id: b.id, imageUrl: b.imageUrl, alt: b.altText || b.event.title, eventId: b.event.id, title: b.event.title, sponsored: b.paidAt !== null,
      startDate: b.event.startDate, endDate: b.event.endDate, venue: b.event.venue, city: b.event.city, ticketSummary: prices.get(b.event.id) ?? null,
    })),
  });
});

// A visitor clicked a homepage banner. Counted only for a banner that is live, and once per visitor per half hour, so
// reloads and repeated taps do not inflate what the organizer paid for. Always answers 204: nothing to read back.
const BANNER_CLICK_WINDOW_MS = 30 * 60 * 1000;
const recentBannerClicks = new Map<string, number>();
router.post("/home/banners/:id/click", bannerClickRateLimit, async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(204).end();
  const now = Date.now();
  const key = `${req.ip ?? ""}:${id.data}`;
  const last = recentBannerClicks.get(key);
  if (last && now - last < BANNER_CLICK_WINDOW_MS) return res.status(204).end();
  recentBannerClicks.set(key, now);
  if (recentBannerClicks.size > 50_000) {
    for (const [entry, at] of recentBannerClicks) if (now - at >= BANNER_CLICK_WINDOW_MS) recentBannerClicks.delete(entry);
  }
  await prisma.homepageBanner.updateMany({ where: { id: id.data, ...liveBannerWhere() }, data: { clickCount: { increment: 1 } } });
  return res.status(204).end();
});

// Popular organizers and featured performers for the homepage. Only organizers with a live public event, and only
// performers an organizer has made public on a live public event.
router.get("/home/spotlight", publicReadRateLimit, async (_req, res) => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const liveEvent = {
    status: "PUBLISHED" as const,
    visibility: "public" as const,
    archivedAt: null,
    OR: [{ endDate: null }, { endDate: { gte: today } }],
  };

  const [organizers, performers] = await Promise.all([
    prisma.organizer.findMany({
      where: { suspended: false, publicProfileEnabled: true, slug: { not: null }, events: { some: liveEvent } },
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        city: true,
        _count: { select: { follows: true, events: { where: liveEvent } } },
      },
      orderBy: [{ follows: { _count: "desc" } }, { events: { _count: "desc" } }, { name: "asc" }],
      take: 8,
    }),
    prisma.eventParticipant.findMany({
      where: {
        status: "ACTIVE",
        isPublic: true,
        archivedAt: null,
        photoUrl: { not: null },
        OR: [
          { participantType: "SPEAKER", event: { ...liveEvent, moduleEnablements: { some: { moduleType: "SPEAKERS", enabled: true } } } },
          { participantType: "CUSTOM", event: { ...liveEvent, moduleEnablements: { some: { moduleType: "PARTICIPANTS", enabled: true } } } },
        ],
      },
      orderBy: [{ event: { startDate: "asc" } }, { sortOrder: "asc" }, { name: "asc" }],
      take: 24,
      select: {
        id: true,
        name: true,
        title: true,
        organization: true,
        customType: true,
        participantType: true,
        photoUrl: true,
        event: { select: { id: true, title: true, startDate: true } },
      },
    }),
  ]);

  // One card per person even if they appear on several events (the soonest event wins).
  const seen = new Set<string>();
  const uniquePerformers = performers.filter((p) => {
    const key = p.name.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);

  res.set("Cache-Control", "public, max-age=120");
  res.json({
    organizers: organizers.map((o) => ({ id: o.id, name: o.name, slug: o.slug, logoUrl: o.logoUrl, city: o.city, liveEvents: o._count.events, followers: o._count.follows })),
    performers: uniquePerformers.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.customType?.trim() || p.title?.trim() || (p.participantType === "SPEAKER" ? "Speaker" : "Performer"),
      organization: p.organization,
      photoUrl: p.photoUrl,
      eventId: p.event.id,
      eventTitle: p.event.title,
      eventStart: p.event.startDate,
    })),
  });
});

router.get("/exhibitions/:id", eventPageRateLimit, async (req, res) => {
  await releaseExpiredReservations(req.params.id);

  // 001E: Event is authoritative for universal public identity/lifecycle.
  // Exhibition remains the operational/content compatibility payload.
  const event = await prisma.event.findFirst({
    where: { exhibition: { id: req.params.id } },
    include: {
      organizer: { select: { id: true, name: true, slug: true, logoUrl: true, kycStatus: true } },
      category: { select: { id: true, name: true, slug: true } },
      moduleEnablements: {
        where: { moduleType: "TICKETING", enabled: true },
        select: { id: true },
      },
      exhibition: {
        include: {
          organizer: { select: { id: true, name: true, slug: true, logoUrl: true, kycStatus: true } },
          ticketTypes: { where: { visible: true } },
          stalls: {
            where: { status: "available", ...notHeldWhere() },
            select: { id: true, code: true, stallType: true, size: true, price: true, status: true, posX: true, posY: true, width: true, height: true },
          },
          media: { where: { active: true }, orderBy: { sortOrder: "asc" } },
          schedules: { where: { active: true }, orderBy: [{ date: "asc" }, { sortOrder: "asc" }] },
          highlights: { where: { active: true }, orderBy: { sortOrder: "asc" } },
          audiences: { where: { active: true }, orderBy: { sortOrder: "asc" } },
          faqs: { where: { active: true }, orderBy: { sortOrder: "asc" } },
        },
      },
    },
  });

  let exhibition = event?.exhibition ?? null;
  if (
    event &&
    exhibition &&
    (event.status === "PUBLISHED" || event.status === "COMPLETED") &&
    event.visibility === "public" &&
    event.archivedAt === null
  ) {
    const statusMap = { PUBLISHED: "live", COMPLETED: "completed" } as const;
    exhibition = {
      ...exhibition,
      organizer: event.organizer,
      name: event.title,
      description: event.description,
      venue: event.venue,
      city: event.city,
      startDate: event.startDate,
      endDate: event.endDate,
      coverImageUrl: event.coverImageUrl,
      refundPolicy: event.refundPolicy,
      terms: event.terms,
      status: statusMap[event.status],
      visibility: event.visibility,
    };
  } else if (event) {
    // A linked Event is authoritative. Never fall back to legacy Exhibition
    // visibility/lifecycle when the canonical Event is private/unpublished.
    exhibition = null;
  } else {
    // Legacy compatibility: only unlinked Exhibitions use the old lifecycle.
    exhibition = await prisma.exhibition.findFirst({
      where: { id: req.params.id, status: { in: ["live", "completed"] }, visibility: "public" },
      include: {
        organizer: { select: { id: true, name: true, slug: true, logoUrl: true, kycStatus: true } },
        ticketTypes: { where: { visible: true } },
        stalls: {
          where: { status: "available", ...notHeldWhere() },
          select: { id: true, code: true, stallType: true, size: true, price: true, status: true, posX: true, posY: true, width: true, height: true },
        },
        media: { where: { active: true }, orderBy: { sortOrder: "asc" } },
        schedules: { where: { active: true }, orderBy: [{ date: "asc" }, { sortOrder: "asc" }] },
        highlights: { where: { active: true }, orderBy: { sortOrder: "asc" } },
        audiences: { where: { active: true }, orderBy: { sortOrder: "asc" } },
        faqs: { where: { active: true }, orderBy: { sortOrder: "asc" } },
      },
    });
  }

  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });
  const ticketTypes = await withRemainingStock(exhibition.ticketTypes, event?.id);
  // The public visitor flow may use Universal Event checkout only when every visible legacy ticket has an
  // explicit mapping to this Exhibition's canonical Event catalog.
  const linkedEventCheckoutEnabled = Boolean(
    event &&
    event.eventType === "EXHIBITION" &&
    event.status === "PUBLISHED" &&
    event.visibility === "public" &&
    event.archivedAt === null &&
    event.moduleEnablements.length > 0 &&
    event.exhibition &&
    event.exhibition.eventId === event.id &&
    event.exhibition.status === "live" &&
    event.exhibition.visibility === "public" &&
    ticketTypes.length > 0 &&
    ticketTypes.every((ticket) => ticket.eventTicketTypeId)
  );
  const { ownerId: _ownerId, ...publicExhibition } = exhibition;
  res.json({
    exhibition: {
      ...publicExhibition,
      ticketTypes,
      eventId: event?.id ?? exhibition.eventId ?? null,
      linkedEventCheckoutEnabled,
    },
  });
});

// Phase 24 — public exhibitor directory for the event-detail page. Same
// visibility gate as GET /exhibitions/:id above (404s the same way for a
// draft/paused/private/nonexistent event — no separate enumeration signal).
// Only `status: "confirmed"` participations are ever returned: every earlier
// ParticipationStatus (applied/approved/stall_pending/stall_reserved/
// payment_pending/rejected/cancelled) means the exhibitor isn't a settled,
// real participant yet and must never appear in a public "who's exhibiting"
// list. Selected business fields are deliberately the same public-safe
// subset PUBLIC_ORGANIZER_SELECT already establishes for organizers — never
// gst/pan/address/bankAccount*/suspended*.
const EXHIBITORS_PAGE_SIZE = 24;
/** A list longer than this gets product filters. */
const PRODUCT_FILTER_FROM = 12;

router.get("/exhibitions/:id/exhibitors", eventPageRateLimit, async (req, res) => {
  const visible = await publicExhibitionExists(req.params.id);
  if (!visible) return res.status(404).json({ error: "Exhibition not found" });

  const exhibition = { id: req.params.id };
  const page = Math.max(1, Number(req.query.page) || 1);
  // Optional company search (name, business type or what they exhibit), matched on the server so it covers every page.
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const where = {
    exhibitionId: exhibition.id,
    status: "confirmed" as const,
    ...(q
      ? { business: { OR: [{ companyName: { contains: q, mode: "insensitive" as const } }, { businessType: { contains: q, mode: "insensitive" as const } }, { products: { contains: q, mode: "insensitive" as const }, suspended: false }] } }
      : {}),
  };

  const [participations, total] = await Promise.all([
    prisma.exhibitionExhibitor.findMany({
      where,
      orderBy: { confirmedAt: "asc" },
      skip: (page - 1) * EXHIBITORS_PAGE_SIZE,
      take: EXHIBITORS_PAGE_SIZE,
      select: {
        id: true,
        boothNumber: true,
        business: {
          select: { id: true, companyName: true, businessType: true, logoUrl: true, kycStatus: true, products: true, suspended: true, directoryListed: true, kycWorkflowStatus: true },
        },
        // Where to find them: only stalls that are actually theirs (paid for), by public stall code.
        stalls: { where: { status: "sold" }, select: { id: true, code: true }, orderBy: { code: "asc" } },
      },
    }),
    prisma.exhibitionExhibitor.count({ where }),
  ]);

  // A suspended business keeps its name in the list, but not its badge or its own words.
  const exhibitors = participations.map(({ business: { suspended, directoryListed, kycWorkflowStatus, ...business }, ...participation }) => ({
    ...participation,
    // hasPage: they have a public page of their own to open (the same rule as listedBusinessWhere).
    business: suspended ? { ...business, kycStatus: "pending" as const, products: null, hasPage: false } : { ...business, hasPage: directoryListed && kycWorkflowStatus === "verified" && !!business.companyName },
  }));

  // What visitors can narrow a long list by; asked for once, with the first page of the whole list.
  const products = !q && page === 1 && total > PRODUCT_FILTER_FROM
    ? commonProducts((await prisma.exhibitionExhibitor.findMany({ where: { ...where, business: { suspended: false, products: { not: null } } }, select: { business: { select: { products: true } } } })).map((row) => row.business.products))
    : [];

  res.json({ exhibitors, total, page, pageSize: EXHIBITORS_PAGE_SIZE, products });
});

// Phase 28 — public "get published floor plan" for an exhibition. Same
// visibility gate and 404-not-403 convention as GET /exhibitions/:id and
// GET /exhibitions/:id/exhibitors above: a private/draft/nonexistent
// exhibition, or one with no *published* floor plan, both resolve to a
// plain 404 with no distinguishing signal. `floor_plans`/`floor_plan_objects`
// are managed via raw SQL by server/src/routes/floorPlanLayout.ts (the
// organizer-only editor) because their Prisma client models aren't wired up
// for app-level use yet — this route mirrors that same raw-SQL style. Their
// columns are already declared as quoted camelCase identifiers in the FP-02
// migration (e.g. "canvasWidth", "publishedAt"), so no snake_case-vs-camelCase
// aliasing mismatch exists here; DECIMAL columns are still explicitly
// Number()-converted below since $queryRaw returns them as Prisma.Decimal,
// never left as-is or restated as a mismatched TS type. Only the public-safe
// stall fields are ever attached to an object — never buyerName/buyerEmail —
// matching the same private-field redaction PUBLIC_ORGANIZER_SELECT applies
// to organizers elsewhere in this file.
router.get("/exhibitions/:id/floor-plan", eventPageRateLimit, async (req, res) => {
  const visible = await publicExhibitionExists(req.params.id);
  if (!visible) return res.status(404).json({ error: "Exhibition not found" });

  const exhibition = { id: req.params.id };

  // Phase 30 (FP-05): see the identical comment on GET /exhibitions/:id above.
  await releaseExpiredReservations(exhibition.id);

  const floorPlan = await getPublishedFloorPlan(exhibition.id);
  if (!floorPlan) return res.status(404).json({ error: "No published floor plan" });

  return res.json({ floorPlan });
});

// Every hall's published plan, in hall order. An exhibition with nothing published is
// not an error here: the list is just empty (the single-plan route above keeps its 404).
router.get("/exhibitions/:id/floor-plans", eventPageRateLimit, async (req, res) => {
  const visible = await publicExhibitionExists(req.params.id);
  if (!visible) return res.status(404).json({ error: "Exhibition not found" });

  await releaseExpiredReservations(req.params.id);

  return res.json({ floorPlans: await getPublishedFloorPlans(req.params.id) });
});

// Someone looked at a published hall map ("map"), or looked at it in 3D ("3d"). The browser sends each once per visit;
// only totals per hall are kept. Always answers 204, so it never tells whether a plan exists.
router.post("/floor-plans/:id/views/:kind", mapViewRateLimit, async (req, res) => {
  const kind = z.enum(["map", "3d"]).safeParse(req.params.kind);
  if (!kind.success) return res.status(204).end();
  const plan = await prisma.floorPlan.findFirst({ where: { id: req.params.id, status: "published" }, select: { hallId: true } });
  if (!plan) return res.status(204).end();
  const [views, views3d] = kind.data === "map" ? [1, 0] : [0, 1];
  await prisma.$executeRaw`
    INSERT INTO "hall_map_views" ("hallId", "views", "views3d") VALUES (${plan.hallId}, ${views}, ${views3d})
    ON CONFLICT ("hallId") DO UPDATE SET "views" = "hall_map_views"."views" + ${views}, "views3d" = "hall_map_views"."views3d" + ${views3d}`;
  return res.status(204).end();
});

// Phase 22.1 — public organizer profile. Only fields deliberately meant to
// be public are selected — never gst/pan/bank*, and never an internal id
// beyond what's needed to look up events. A disabled/suspended/nonexistent
// organizer all resolve to the same 404, so the public API never reveals
// which case it was (no enumeration signal).
const PUBLIC_ORGANIZER_SELECT = {
  id: true,
  name: true,
  slug: true,
  description: true,
  logoUrl: true,
  coverImageUrl: true,
  website: true,
  city: true,
  state: true,
  country: true,
  publicEmail: true,
  publicPhone: true,
  kycStatus: true,
  createdAt: true,
  socialLinks: { where: { active: true }, orderBy: { sortOrder: "asc" as const }, select: { id: true, platform: true, url: true } },
  _count: {
    select: {
      follows: true,
      // 001E Progressive Read Cutover: canonical public event count.
      // Keep the legacy Exhibition count during the migration so older
      // consumers remain compatible while new consumers use events.
      // 001E: Event is canonical for public universal event counts.
      events: {
        where: {
          status: { in: ["PUBLISHED", "COMPLETED"] as ("PUBLISHED" | "COMPLETED")[] },
          visibility: "public" as const,
          archivedAt: null,
        },
      },
    },
  },
};

router.get("/organizers/:slug", publicReadRateLimit, async (req, res) => {
  const organizer = await prisma.organizer.findFirst({
    where: { slug: req.params.slug, publicProfileEnabled: true, suspended: false },
    select: PUBLIC_ORGANIZER_SELECT,
  });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });
  // 001E: public organizer event counts are canonical Event reads.
  // The rating only rolls up events that already show theirs publicly.
  res.json({ organizer: { ...organizer, rating: await organizerPublicRating(organizer.id) } });
});

const EVENTS_PAGE_SIZE = 20;

router.get("/organizers/:slug/events", eventPageRateLimit, async (req, res) => {
  const organizer = await prisma.organizer.findFirst({
    where: { slug: req.params.slug, publicProfileEnabled: true, suspended: false },
    select: { id: true },
  });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const type = req.query.type === "past" ? "past" : "upcoming";
  const page = Math.max(1, Number(req.query.page) || 1);
  // 001E Progressive Read Cutover: universal public event listing now reads
  // from Event, not Exhibition. Exhibition-specific detail remains on the
  // Exhibition relation and is deliberately not migrated here yet.
  // The same rule as the events list: an event counts as coming up until its last day in India is over, also without an
  // end date, and one that is over is "past" whether or not the organizer marked it completed.
  const today = indiaToday();
  const where: Prisma.EventWhereInput =
    type === "past"
      ? { organizerId: organizer.id, visibility: "public", archivedAt: null, OR: [{ status: "COMPLETED" }, { status: "PUBLISHED", endDate: { lt: today } }, { status: "PUBLISHED", endDate: null, startDate: { lt: today } }] }
      : { AND: [{ organizerId: organizer.id }, openEventWhere(today)] };

  const [events, total] = await Promise.all([
    prisma.event.findMany({
      where,
      // Same public fields as GET /events: never internal columns such as
      // ownerId or fee settings, and the organizer the cards link to.
      select: {
        id: true,
        title: true,
        slug: true,
        description: true,
        eventType: true,
        category: { select: { id: true, name: true, slug: true } },
        status: true,
        startDate: true,
        endDate: true,
        timezone: true,
        venue: true,
        city: true,
        coverImageUrl: true,
        organizer: { select: { id: true, name: true, slug: true, logoUrl: true } },
        exhibition: { select: { id: true } },
        moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } },
      },
      orderBy: [{ startDate: type === "past" ? "desc" : "asc" }, { id: "asc" }],
      skip: (page - 1) * EVENTS_PAGE_SIZE,
      take: EVENTS_PAGE_SIZE,
    }),
    prisma.event.count({ where }),
  ]);

  // Preserve the existing response key during the progressive migration so
  // current clients do not break. Each item is now Event-shaped with the
  // legacy `name` alias. New consumers should use the canonical `events` key.
  const summaries = type === "past"
    ? null
    : await getPublicTicketSummaries(events.filter((event) => event.moduleEnablements.length > 0).map((event) => ({ id: event.id, exhibitionId: event.exhibition?.id ?? null })));
  const publicEvents = events.map(({ moduleEnablements: _ticketing, ...event }) => ({ ...event, name: event.title, ticketSummary: summaries?.get(event.id) ?? null }));
  res.json({ exhibitions: publicEvents, events: publicEvents, total, page, pageSize: EVENTS_PAGE_SIZE });
});

// Phase 22.2 — public gallery. Only active, non-archived items, and only
// safe public fields (never internal upload/audit metadata like
// createdByUserId). Same 404-not-403 not-found/private/suspended handling
// as the other public organizer routes above — no enumeration signal.
router.get("/organizers/:slug/gallery", publicReadRateLimit, async (req, res) => {
  const organizer = await prisma.organizer.findFirst({
    where: { slug: req.params.slug, publicProfileEnabled: true, suspended: false },
    select: { id: true },
  });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const items = await prisma.organizerGalleryMedia.findMany({
    where: { organizerId: organizer.id, active: true, archivedAt: null },
    orderBy: { sortOrder: "asc" },
    select: { id: true, imageUrl: true, caption: true, altText: true, isFeatured: true },
  });
  res.json({ items });
});

// ---------------------------------------------------------------------------
// Phase 22.4 — public discovery/search.
//
// ARCHITECTURE DECISION: one coherent endpoint (`GET /discover?type=events|
// organizers&...`), not two separate ones. The frontend's UI is a single
// search bar with an Events/Organizers tab switch, which maps naturally to
// one endpoint with a `type` discriminator sharing the same q/pagination
// envelope — two endpoints would just duplicate that plumbing.
//
// SEARCH STRATEGY / SCALABILITY BOUNDARY (documented per the phase brief):
// no Elasticsearch/Algolia/Meilisearch exists or is justified at current
// product scale. Filtering happens via Postgres `ILIKE` through Prisma's
// `contains`/`mode: "insensitive"` (fully parameterized by the ORM — no raw
// SQL, no injection surface). Relevance ranking (exact > prefix > partial >
// other-field match) is computed in application code after a single bounded
// fetch (MAX_CANDIDATES rows), then paginated in memory — deliberately NOT
// a second per-page database round trip with custom SQL ORDER BY, since
// Prisma has no portable way to express "rank by match quality" and hand-
// rolling raw parameterized SQL for it would be a second, harder-to-audit
// query path for a marginal gain at this data volume. This does not scale
// indefinitely: if any single filter combination's matching-row count
// exceeds MAX_CANDIDATES, ranking/pagination beyond that cutoff would be
// inaccurate. At that point (which today's real data volume — a handful to
// low hundreds of organizers/events — is nowhere near) the right fix is
// DB-side ranking via Postgres full-text search (`tsvector`/`ts_rank`) or a
// trigram index (`pg_trgm`), not a bigger in-app sort.
// ---------------------------------------------------------------------------

const MAX_CANDIDATES = 1000;
const DISCOVER_PAGE_SIZE_MAX = 50;
const DISCOVER_PAGE_SIZE_DEFAULT = 20;

function relevanceScore(text: string | null | undefined, q: string): number {
  if (!text) return 3;
  const lower = text.toLowerCase();
  if (lower === q) return 0;
  if (lower.startsWith(q)) return 1;
  if (lower.includes(q)) return 2;
  return 3;
}

const discoverQuerySchema = z.object({
  type: z.enum(["events", "organizers"]).default("events"),
  q: z.string().trim().max(200).optional(),
  category: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
  state: z.string().trim().max(100).optional(),
  country: z.string().trim().max(100).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  // Phase 22.5 — migrated from ExhibitionListing.tsx's client-side price
  // slider. "Price" means an event's MINIMUM visible ticket type price (the
  // same definition src/components/ExhibitionCard.tsx's getMinTicketPrice
  // already uses) — there is no separate "event price" field on Exhibition
  // itself. Rejects negative values (400), consistent with page/limit.
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  sort: z.string().optional(),
  // Organizers only: "4" keeps organizers with a public rating of 4 or more (see organizerPublicRatings).
  rated: z.enum(["4"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(DISCOVER_PAGE_SIZE_MAX).default(DISCOVER_PAGE_SIZE_DEFAULT),
});

router.get("/discover", publicSearchRateLimit, async (req, res) => {
  // 001E final compatibility decision: repository-wide frontend audit found no supported consumer of
  // /discover?type=events. Keep the endpoint temporarily for external/bookmark compatibility, but
  // explicitly mark the events variant deprecated. Canonical public event discovery is /api/public/events.
  if (String(req.query.type ?? "events") === "events") {
    res.setHeader("Deprecation", "true");
    res.setHeader("Link", "</api/public/events>; rel=" + String.fromCharCode(34) + "successor-version" + String.fromCharCode(34));
  }
  const parsed = discoverQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { type, q, category, city, state, country, dateFrom, dateTo, minPrice, maxPrice, sort, rated, page, limit, } = parsed.data;
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    return res.status(400).json({ error: "minPrice must not exceed maxPrice" });
  }
  const query = q?.toLowerCase();

  // Malformed date strings are treated as "no date filter" rather than a
  // 400 — consistent with this file's existing convention elsewhere
  // (organizers/:slug/events silently defaults an unrecognized `type`).
  const parsedDateFrom = dateFrom ? new Date(dateFrom) : undefined;
  const parsedDateTo = dateTo ? new Date(dateTo) : undefined;
  const validDateFrom = parsedDateFrom && !Number.isNaN(parsedDateFrom.getTime()) ? parsedDateFrom : undefined;
  const validDateTo = parsedDateTo && !Number.isNaN(parsedDateTo.getTime()) ? parsedDateTo : undefined;

  if (type === "organizers") {
    const where = {
      publicProfileEnabled: true,
      suspended: false,
      ...(city ? { city: { equals: city, mode: "insensitive" as const } } : {}),
      ...(state ? { state: { equals: state, mode: "insensitive" as const } } : {}),
      ...(country ? { country: { equals: country, mode: "insensitive" as const } } : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: "insensitive" as const } },
              { description: { contains: query, mode: "insensitive" as const } },
              { city: { contains: query, mode: "insensitive" as const } },
              { state: { contains: query, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const [countAll, allCandidates] = await Promise.all([
      prisma.organizer.count({ where }),
      prisma.organizer.findMany({
        where,
        select: {
          id: true,
          slug: true,
          name: true,
          logoUrl: true,
          description: true,
          city: true,
          state: true,
          country: true,
          kycStatus: true,
          createdAt: true,
          _count: {
            select: {
              follows: true,
              // 001E: public event sorting/counts use the canonical Event lifecycle.
              events: { where: { status: "PUBLISHED", visibility: "public", archivedAt: null, endDate: { gte: new Date() } } },
            },
          },
        },
        take: MAX_CANDIDATES,
      }),
    ]);
    // Each organizer's public rating (events that show theirs, with enough answers), for the card, "Top rated" and "Rated 4+".
    const ratings = await organizerPublicRatings(allCandidates.map((organizer) => organizer.id));
    const candidates = rated ? allCandidates.filter((organizer) => (ratings.get(organizer.id)?.average ?? 0) >= Number(rated)) : allCandidates;
    const total = rated ? candidates.length : countAll;

    // An explicitly requested sort (followers/events/newest) always wins,
    // even with a search term present — relevance is only the DEFAULT
    // ranking when the caller hasn't asked for a specific order (see the
    // discover-endpoint doc comment: "if search text exists, relevance
    // should be preferred" describes the default, not a mandatory override
    // of an explicit sort= the caller passed alongside q=).
    let ranked: typeof candidates;
    switch (sort) {
      case "followers":
        ranked = [...candidates].sort((a, b) => b._count.follows - a._count.follows);
        break;
      case "events":
        ranked = [...candidates].sort((a, b) => b._count.events - a._count.events);
        break;
      case "newest":
        ranked = [...candidates].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        break;
      case "rating":
        // Rated organizers first, by average then by how many answered; the rest by followers.
        ranked = [...candidates].sort((a, b) => {
          const ra = ratings.get(a.id);
          const rb = ratings.get(b.id);
          if (ra && rb) return rb.average - ra.average || rb.count - ra.count || b._count.follows - a._count.follows;
          if (ra || rb) return ra ? -1 : 1;
          return b._count.follows - a._count.follows;
        });
        break;
      default:
        ranked = query
          ? [...candidates].sort((a, b) => relevanceScore(a.name, query) - relevanceScore(b.name, query))
          : [...candidates].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }

    const items = ranked.slice((page - 1) * limit, (page - 1) * limit + limit).map((organizer) => ({ ...organizer, rating: ratings.get(organizer.id) ?? null }));
    return res.json({ type, items, total, page, pageSize: limit });
  }

  // type === "events" — 001E progressive read cutover.
  //
  // Event is now the canonical source for universal discovery fields
  // (identity, title, lifecycle, visibility, dates, location, cover image,
  // organizer). The existing Exhibition relation is retained only as a
  // compatibility bridge for ExhibitionListing.tsx: that legacy consumer
  // still needs Exhibition-owned ticket types and the /exhibition/:id route.
  // Non-exhibition Events are intentionally excluded here until that legacy
  // consumer is migrated to the universal Event card/detail flow.
  const where = {
    status: "PUBLISHED" as const,
    visibility: "public" as const,
    archivedAt: null,
    ...(category ? { category: { name: { equals: category, mode: "insensitive" as const } } } : {}),
    ...(city ? { city: { equals: city, mode: "insensitive" as const } } : {}),
    ...(validDateTo ? { startDate: { lte: validDateTo } } : {}),
    // An event without an end date is a one-day event.
    // Under AND, because the search below has its own OR.
    ...(validDateFrom ? { AND: [{ OR: [{ endDate: { gte: validDateFrom } }, { endDate: null, startDate: { gte: validDateFrom } }] }] } : {}),
    exhibition: {
      status: "live" as const,
      visibility: "public" as const,
      ...(minPrice !== undefined || maxPrice !== undefined
        ? {
            ticketTypes: {
              some: {
                visible: true,
                price: {
                  ...(minPrice !== undefined ? { gte: minPrice } : {}),
                  ...(maxPrice !== undefined ? { lte: maxPrice } : {}),
                },
              },
            },
          }
        : {}),
    },
    ...(query
      ? {
          OR: [
            { title: { contains: query, mode: "insensitive" as const } },
            { description: { contains: query, mode: "insensitive" as const } },
            { venue: { contains: query, mode: "insensitive" as const } },
            { city: { contains: query, mode: "insensitive" as const } },
            { category: { name: { contains: query, mode: "insensitive" as const } } },
            { exhibition: { name: { contains: query, mode: "insensitive" as const }, status: "live" as const, visibility: "public" as const } },
          ],
        }
      : {}),
  };

  // Prisma relation filters above are deliberately kept compatible with the
  // existing Exhibition bridge. Price remains an Exhibition-owned concern
  // until the universal ticketing read cutover; universal Event ticket
  // catalog reads are handled by GET /events and GET /events/:id/tickets.
  const [total, candidates] = await Promise.all([
    prisma.event.count({ where }),
    prisma.event.findMany({
      where,
      select: {
        id: true,
        title: true,
        description: true,
        venue: true,
        city: true,
        startDate: true,
        endDate: true,
        coverImageUrl: true,
        organizer: { select: { id: true, name: true, slug: true, logoUrl: true, kycStatus: true } },
        category: { select: { id: true, name: true, slug: true } },
        exhibition: {
          select: {
            id: true,
            name: true,
            category: true,
            description: true,
            venue: true,
            city: true,
            startDate: true,
            endDate: true,
            coverImageUrl: true,
            floorPlanUrl: true,
            status: true,
            visibility: true,
            refundPolicy: true,
            terms: true,
            createdAt: true,
            updatedAt: true,
            ticketTypes: { where: { visible: true } },
          },
        },
        createdAt: true,
      },
      take: MAX_CANDIDATES,
    }),
  ]);

  type DiscoverEventCandidate = Awaited<typeof candidates>[number];
  const legacyCandidates = candidates.map((event): NonNullable<DiscoverEventCandidate["exhibition"]> & { eventId: string; eventTitle: string; eventDescription: string | null; eventVenue: string | null; eventCity: string | null; eventStartDate: Date | null; eventEndDate: Date | null; eventCoverImageUrl: string | null; eventCreatedAt: Date; organizer: DiscoverEventCandidate["organizer"]; } => ({
    ...event.exhibition!,
    eventId: event.id,
    eventTitle: event.title,
    eventDescription: event.description,
    eventVenue: event.venue,
    eventCity: event.city,
    eventStartDate: event.startDate,
    eventEndDate: event.endDate,
    eventCoverImageUrl: event.coverImageUrl,
    eventCreatedAt: event.createdAt,
    organizer: event.organizer,
  }));

  const withDistance = legacyCandidates;

  function minTicketPrice(e: (typeof withDistance)[number]): number {
    const prices = e.ticketTypes.map((t) => Number(t.price));
    return prices.length ? Math.min(...prices) : 0;
  }

  let ranked: typeof withDistance;
  switch (sort) {
    case "newest":
      ranked = [...withDistance].sort((a, b) => b.eventCreatedAt.getTime() - a.eventCreatedAt.getTime());
      break;
    case "soonest":
      ranked = [...withDistance].sort((a, b) => (a.eventStartDate?.getTime() ?? Infinity) - (b.eventStartDate?.getTime() ?? Infinity));
      break;
    case "price-low":
      ranked = [...withDistance].sort((a, b) => minTicketPrice(a) - minTicketPrice(b));
      break;
    case "price-high":
      ranked = [...withDistance].sort((a, b) => minTicketPrice(b) - minTicketPrice(a));
      break;
    default:
      ranked = query
        ? [...withDistance].sort((a, b) => relevanceScore(a.eventTitle, query) - relevanceScore(b.eventTitle, query))
        : [...withDistance].sort((a, b) => (a.eventStartDate?.getTime() ?? Infinity) - (b.eventStartDate?.getTime() ?? Infinity));
  }

  const items = ranked.slice((page - 1) * limit, (page - 1) * limit + limit).map((e) => ({
    ...e,
    // Preserve the legacy ExhibitionCard contract while exposing the
    // canonical Event identity to future consumers.
    name: e.eventTitle,
    description: e.eventDescription,
    venue: e.eventVenue,
    city: e.eventCity,
    startDate: e.eventStartDate,
    endDate: e.eventEndDate,
    coverImageUrl: e.eventCoverImageUrl,
    eventId: e.eventId,
  }));

  return res.json({ type, items, total, page, pageSize: limit });
});

const PUBLIC_EVENTS_PAGE_SIZE_MAX = 50;
const PUBLIC_EVENTS_PAGE_SIZE_DEFAULT = 20;

const publicEventsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  eventType: z.enum(["EXHIBITION", "CONFERENCE", "WORKSHOP", "SEMINAR", "CONCERT", "FESTIVAL", "SPORTS", "COMMUNITY", "OTHER"]).optional(),
  // Include linked Exhibition opportunities and standalone Events with the EXHIBITORS module enabled.
  exhibitorEligible: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  categoryId: z.string().optional(),
  // A genre (sub-category) of the category, e.g. Music -> Bollywood.
  genreId: z.string().optional(),
  // Events held in this language (one of the event's languages).
  languageId: z.string().optional(),
  // Session style, one entry of the platform format list.
  formatId: z.string().optional(),
  // Where the visitor can attend: online (online and hybrid events) or in_person (in-person and hybrid events).
  attendance: z.enum(["online", "in_person"]).optional(),
  city: z.string().trim().max(100).optional(),
  // Exhibitor discovery: venue state, and the price band of stalls that can still be booked.
  state: z.string().trim().max(100).optional(),
  minPrice: z.coerce.number().min(0).max(100_000_000).optional(),
  maxPrice: z.coerce.number().min(0).max(100_000_000).optional(),
  // "free": events that have at least one free ticket type (what the card shows as "Free"). Not the stall price band above.
  price: z.enum(["free"]).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  // price-low / price-high follow the "From" price on the card; popular counts saves, tickets and registrations.
  // rating: past events by their own public rating, upcoming events (not rated yet) by their organizer's.
  sort: z.enum(["soonest", "newest", "title", "price-low", "price-high", "popular", "rating"]).default("soonest"),
  // "4": only events rated 4 stars or more, by the same rating the "rating" order uses.
  rated: z.enum(["4"]).optional(),
  // upcoming (default): events that have not finished. past: events that have, most recent first.
  when: z.enum(["upcoming", "past"]).default("upcoming"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(PUBLIC_EVENTS_PAGE_SIZE_MAX).default(PUBLIC_EVENTS_PAGE_SIZE_DEFAULT),
});

// ETX-EVENT-001D.2 — universal public discovery. This is deliberately
// separate from the legacy Exhibition discovery contract above: it exposes
// only the universal Event surface and never requires authentication.
// PUBLISHED + public + not archived is the server-authoritative visibility
// gate. Private/draft/paused/cancelled/archived Events are never returned.
/** The active event languages, for the events page Language filter. */
/** The active event formats (session styles), for the events page Format filter. */
router.get("/event-formats", publicSearchRateLimit, async (_req, res) => {
  const formats = await prisma.eventFormat.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } });
  return res.json({ formats });
});

router.get("/event-languages", publicSearchRateLimit, async (_req, res) => {
  const languages = await prisma.eventLanguage.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } });
  return res.json({ languages });
});

router.get("/event-categories", eventPageRateLimit, async (_req, res) => {
  // Top-level categories, each with its active genres (sub-categories) for the Genre filter.
  const categories = await prisma.eventCategory.findMany({
    where: { active: true, parentCategoryId: null },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true, name: true, slug: true, description: true, parentCategoryId: true,
      children: { where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } },
    },
  });
  return res.json({ categories: categories.map(({ children, ...category }) => ({ ...category, genres: children })) });
});

/** `fewLeft`: how many tickets are left, only when every ticket still on sale is inside the organizer's "Filling fast" rule. */
export type PublicTicketSummary = { minPrice: number; maxPrice: number; soldOut: boolean; currency: "INR"; fewLeft?: number };

/**
 * Price and sold-out state for discovery cards, from the same catalogue and inventory rules as
 * GET /events/:id/tickets: linked exhibitions read their visible legacy ticket types, standalone
 * events read ACTIVE ticket types inside their sale window. Read-only: expired reservations are
 * excluded by getTicketInventoryUsage's expiresAt check rather than written back here.
 * Prices cover tickets that still have stock; when everything is gone, the card says sold out.
 * Events without ticketing (or with no ticket on sale) get null, so the card shows no price.
 */
export async function getPublicTicketSummaries(events: Array<{ id: string; exhibitionId: string | null }>): Promise<Map<string, PublicTicketSummary>> {
  const result = new Map<string, PublicTicketSummary>();
  if (events.length === 0) return result;
  const now = new Date();
  const exhibitionIds = events.map((event) => event.exhibitionId).filter((id): id is string => Boolean(id));
  const standaloneIds = events.filter((event) => !event.exhibitionId).map((event) => event.id);

  const [legacyTypes, eventTypes] = await Promise.all([
    exhibitionIds.length
      ? prisma.ticketType.findMany({
          where: {
            exhibitionId: { in: exhibitionIds },
            visible: true,
            AND: [
              { OR: [{ saleStartsAt: null }, { saleStartsAt: { lte: now } }] },
              { OR: [{ saleEndsAt: null }, { saleEndsAt: { gt: now } }] },
            ],
          },
          select: { id: true, exhibitionId: true, price: true, quantity: true, eventTicketType: { select: { lowStockPercent: true } } },
        })
      : [],
    standaloneIds.length
      ? prisma.eventTicketType.findMany({
          where: {
            eventId: { in: standaloneIds },
            status: "ACTIVE",
            AND: [
              { OR: [{ saleStartsAt: null }, { saleStartsAt: { lte: now } }] },
              { OR: [{ saleEndsAt: null }, { saleEndsAt: { gt: now } }] },
            ],
          },
          select: { id: true, eventId: true, legacyTicketTypeId: true, price: true, capacity: true, lowStockPercent: true },
        })
      : [],
  ]);

  const rows: Array<{ eventId: string; price: number; remaining: number; low: boolean }> = [];
  const isLow = (remaining: number, capacity: number, percent: number) => remaining > 0 && percent > 0 && remaining * 100 <= capacity * percent;
  const eventIdByExhibition = new Map(events.filter((event) => event.exhibitionId).map((event) => [event.exhibitionId as string, event.id]));
  for (const exhibitionId of exhibitionIds) {
    const eventId = eventIdByExhibition.get(exhibitionId)!;
    const stocked = await withRemainingStock(legacyTypes.filter((type) => type.exhibitionId === exhibitionId), eventId);
    for (const type of stocked) rows.push({ eventId, price: Number(type.price), remaining: type.remaining, low: isLow(type.remaining, type.quantity, type.eventTicketType?.lowStockPercent ?? 0) });
  }
  for (const type of eventTypes) {
    const usage = await getTicketInventoryUsage(prisma, { legacyTicketTypeId: type.legacyTicketTypeId, eventTicketTypeId: type.id }, now);
    const remaining = Math.max(0, type.capacity - usage.totalConsumedQuantity);
    rows.push({ eventId: type.eventId, price: Number(type.price), remaining, low: isLow(remaining, type.capacity, type.lowStockPercent) });
  }

  for (const event of events) {
    const own = rows.filter((row) => row.eventId === event.id);
    if (own.length === 0) continue;
    const inStock = own.filter((row) => row.remaining > 0);
    const priced = inStock.length > 0 ? inStock : own;
    const prices = priced.map((row) => row.price);
    const fewLeft = inStock.length > 0 && inStock.every((row) => row.low) ? inStock.reduce((sum, row) => sum + row.remaining, 0) : 0;
    result.set(event.id, { minPrice: Math.min(...prices), maxPrice: Math.max(...prices), soldOut: inStock.length === 0, currency: "INR", ...(fewLeft > 0 ? { fewLeft } : {}) });
  }
  return result;
}

/**
 * How many people an event has drawn, for the "Most popular" order: people who saved it (saves
 * live on the linked exhibition), tickets issued and not cancelled or refunded, and confirmed
 * registrations that came without a ticket, so a ticket holder is not counted twice.
 */
async function getPublicEventPopularity(events: Array<{ id: string; exhibitionId: string | null }>): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (events.length === 0) return result;
  const eventIds = events.map((event) => event.id);
  const exhibitionIds = events.map((event) => event.exhibitionId).filter((id): id is string => Boolean(id));
  const [saves, tickets, registrations] = await Promise.all([
    exhibitionIds.length
      ? prisma.savedExhibition.groupBy({ by: ["exhibitionId"], where: { exhibitionId: { in: exhibitionIds } }, _count: { _all: true } })
      : [],
    prisma.eventTicket.groupBy({ by: ["eventId"], where: { eventId: { in: eventIds }, status: { notIn: ["CANCELLED", "REFUNDED"] } }, _count: { _all: true } }),
    prisma.eventRegistration.groupBy({
      by: ["eventId"],
      where: { eventId: { in: eventIds }, status: "CONFIRMED", eventTicketReservations: { none: {} } },
      _count: { _all: true },
    }),
  ]);
  const savesByExhibition = new Map(saves.map((row) => [row.exhibitionId, row._count._all]));
  const add = (eventId: string, count: number) => result.set(eventId, (result.get(eventId) ?? 0) + count);
  for (const event of events) if (event.exhibitionId) add(event.id, savesByExhibition.get(event.exhibitionId) ?? 0);
  for (const row of tickets) add(row.eventId, row._count._all);
  for (const row of registrations) add(row.eventId, row._count._all);
  return result;
}

const SEARCHABLE_EVENT_TYPES =["EXHIBITION", "CONFERENCE", "WORKSHOP", "SEMINAR", "CONCERT", "FESTIVAL", "SPORTS", "COMMUNITY"] as const;

/** Event types a search word names: the word, or its singular, is the start of the type's name. */
function searchableEventTypes(word: string) {
  const stem = word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
  if (stem.length < 3) return [];
  return SEARCHABLE_EVENT_TYPES.filter((type) => type.toLowerCase().startsWith(stem));
}

router.get("/events", eventListRateLimit, async (req, res) => {
  const parsed = publicEventsQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const { q, eventType, exhibitorEligible, categoryId, genreId, languageId, formatId, attendance, city, state, minPrice, maxPrice, price, dateFrom, dateTo, sort, rated, when, page, limit } = parsed.data;
  const parsedDateFrom = dateFrom ? new Date(dateFrom) : undefined;
  const parsedDateTo = dateTo ? new Date(dateTo) : undefined;
  const validDateFrom = parsedDateFrom && !Number.isNaN(parsedDateFrom.getTime()) ? parsedDateFrom : undefined;
  const validDateTo = parsedDateTo && !Number.isNaN(parsedDateTo.getTime()) ? parsedDateTo : undefined;

  if (validDateFrom && validDateTo && validDateFrom > validDateTo) {
    return res.status(400).json({ error: "dateFrom must not be after dateTo" });
  }
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    return res.status(400).json({ error: "minPrice must not be above maxPrice" });
  }

  // The whole phrase is tried first, as typed. When it finds nothing, each word only has to appear
  // somewhere (title, description, venue, city, category or event type), in any order, so
  // "summit ahmedabad" still finds "Ahmedabad Tech Summit" and "concerts" finds concerts.
  const phrase = q?.toLowerCase();
  const phraseClauses: Prisma.EventWhereInput[] = phrase
    ? [{
        OR: [
          { title: { contains: phrase, mode: "insensitive" } },
          { description: { contains: phrase, mode: "insensitive" } },
          { venue: { contains: phrase, mode: "insensitive" } },
          { city: { contains: phrase, mode: "insensitive" } },
        ],
      }]
    : [];
  const searchWords = (q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const wordClauses: Prisma.EventWhereInput[] = searchWords.map((word) => ({
    OR: [
      // "conference", "concerts" or "workshop" also find events of that type.
      ...searchableEventTypes(word).map((type) => ({ eventType: type })),
      { title: { contains: word, mode: "insensitive" as const } },
      { description: { contains: word, mode: "insensitive" as const } },
      { venue: { contains: word, mode: "insensitive" as const } },
      { city: { contains: word, mode: "insensitive" as const } },
      { category: { name: { contains: word, mode: "insensitive" as const } } },
    ],
  }));
  const today = startOfUtcDay();
  // Upcoming and past are two views of the same table. "Ended" is read from the dates because
  // nothing moves PUBLISHED events to COMPLETED on its own. Events without an end date are
  // judged by their start date. An explicit dateFrom still wins over the default window.
  const endedClause = { OR: [{ status: "COMPLETED" as const }, { endDate: { lt: today } }, { endDate: null, startDate: { lt: today } }] };
  const notEndedClause = { status: "PUBLISHED" as const, OR: [{ endDate: { gte: today } }, { endDate: null, startDate: { gte: today } }, { endDate: null, startDate: null }] };
  const windowClause = when === "past" ? endedClause : validDateFrom ? {} : notEndedClause;
  // Free: ticketing is on and there is a visible free ticket type on the linked exhibition, or an active free one on
  // the event itself. Same rule as the card, which shows a price only when the ticketing module is enabled.
  const freeClause: Prisma.EventWhereInput[] = price === "free"
    ? [{
        moduleEnablements: { some: { moduleType: "TICKETING" as const, enabled: true } },
        OR: [
          { exhibition: { is: { ticketTypes: { some: { visible: true, price: 0 } } } } },
          { ticketTypes: { some: { status: "ACTIVE" as const, price: 0 } } },
        ],
      }]
    : [];
  const buildWhere = (searchClauses: Prisma.EventWhereInput[]): Prisma.EventWhereInput => ({
    status: { in: when === "past" ? [...PUBLIC_EVENT_STATUSES] : ["PUBLISHED" as const] },
    visibility: "public" as const,
    archivedAt: null,
    AND: [windowClause, ...freeClause, ...searchClauses],
    ...(eventType ? { eventType } : {}),
    ...(exhibitorEligible
      ? {
          AND: [windowClause, ...freeClause, ...searchClauses, {
            OR: [
              { eventType: "EXHIBITION" as const, exhibition: { isNot: null } },
              {
                eventType: { not: "EXHIBITION" as const },
                exhibition: { is: null },
                moduleEnablements: { some: { moduleType: "EXHIBITORS" as const, enabled: true } },
              },
            ],
          }],
        }
      : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(genreId ? { genreId } : {}),
    ...(languageId ? { languages: { some: { id: languageId } } } : {}),
    ...(formatId ? { formatId } : {}),
    // Hybrid events can be attended either way, so they match both.
    ...(attendance === "online" ? { attendanceMode: { in: ["ONLINE" as const, "HYBRID" as const] } } : attendance === "in_person" ? { attendanceMode: { in: ["IN_PERSON" as const, "HYBRID" as const] } } : {}),
    ...(city ? { city: { equals: city, mode: "insensitive" as const } } : {}),
    // Only events with an active physical venue carry a structured state.
    ...(state ? { physicalVenue: { is: { state: { equals: state, mode: "insensitive" as const }, status: "active" as const, archivedAt: null } } } : {}),
    // A price band means "has a bookable stall in this range": stall-less events cannot match it.
    ...(minPrice !== undefined || maxPrice !== undefined
      ? {
          exhibition: {
            is: {
              stalls: {
                some: {
                  status: "available" as const,
                  ...notHeldWhere(),
                  price: { ...(minPrice !== undefined ? { gte: minPrice } : {}), ...(maxPrice !== undefined ? { lte: maxPrice } : {}) },
                },
              },
            },
          },
        }
      : {}),
    ...(validDateTo ? { startDate: { lte: validDateTo } } : {}),
    // An event without an end date is a one-day event.
    ...(validDateFrom ? { OR: [{ endDate: { gte: validDateFrom } }, { endDate: null, startDate: { gte: validDateFrom } }] } : {}),
  });

  let where = buildWhere(phraseClauses);
  let total = await prisma.event.count({ where });
  if (total === 0 && searchWords.length > 0) {
    where = buildWhere(wordClauses);
    total = await prisma.event.count({ where });
  }

  // The rating that counts for "Top rated" and "Rated 4+": a finished event's own public rating; an upcoming event has
  // no answers yet, so its organizer's rating stands in. Worked out, not stored, so every match is rated before paging.
  let ratingRankedIds: string[] | null = null;
  if (sort === "rating" || rated) {
    const candidates = await prisma.event.findMany({ where, select: { id: true, startDate: true, organizerId: true } });
    const ratings = when === "past"
      ? await publicRatings(candidates.map((event) => event.id))
      : await organizerPublicRatings([...new Set(candidates.map((event) => event.organizerId))]);
    const ratingOf = (event: (typeof candidates)[number]): PublicRating | null =>
      (when === "past" ? ratings.get(event.id) : ratings.get(event.organizerId)) ?? null;
    let items = candidates.map((event) => ({ id: event.id, startDate: event.startDate, rating: ratingOf(event) }));
    if (rated) items = items.filter((item) => item.rating !== null && item.rating.average >= Number(rated));
    if (rated) {
      where = { AND: [where, { id: { in: items.map((item) => item.id) } }] };
      total = items.length;
    }
    if (sort === "rating") ratingRankedIds = sortByRating(items, when).map((item) => item.id);
  }

  const listSelect = {
    id: true,
    title: true,
    slug: true,
    description: true,
    eventType: true,
    categoryId: true,
    category: { select: { id: true, name: true, slug: true } },
    genre: { select: { id: true, name: true, slug: true } },
    attendanceMode: true,
    format: { select: { id: true, name: true, slug: true } },
    languages: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } },
    status: true,
    visibility: true,
    startDate: true,
    endDate: true,
    startTime: true,
    endTime: true,
    timezone: true,
    venue: true,
    city: true,
    physicalVenue: { select: { id: true, name: true, code: true, city: true, state: true, country: true, postalCode: true, status: true, archivedAt: true } },
    coverImageUrl: true,
    organizer: { select: { id: true, name: true, slug: true, logoUrl: true } },
    exhibition: { select: { id: true } },
    moduleEnablements: { where: { moduleType: "TICKETING" as const, enabled: true }, select: { id: true } },
  } satisfies Prisma.EventSelect;

  let events: Array<Prisma.EventGetPayload<{ select: typeof listSelect }>>;
  let ticketSummaries: Map<string, PublicTicketSummary> | null = null;
  if (ratingRankedIds) {
    const pageIds = ratingRankedIds.slice((page - 1) * limit, page * limit);
    const rows = await prisma.event.findMany({ where: { id: { in: pageIds } }, select: listSelect });
    const rowById = new Map(rows.map((row) => [row.id, row]));
    events = pageIds.map((id) => rowById.get(id)).filter((row): row is (typeof rows)[number] => Boolean(row));
  } else if (sort === "price-low" || sort === "price-high" || sort === "popular") {
    // The card price and popularity are worked out, not stored, so every match is ranked before paging.
    const candidates = await prisma.event.findMany({
      where,
      select: { id: true, startDate: true, exhibition: { select: { id: true } }, moduleEnablements: listSelect.moduleEnablements },
    });
    let rankedIds: string[];
    if (sort === "popular") {
      const popularity = await getPublicEventPopularity(candidates.map((event) => ({ id: event.id, exhibitionId: event.exhibition?.id ?? null })));
      rankedIds = sortByPopularity(candidates.map((event) => ({ id: event.id, startDate: event.startDate, popularity: popularity.get(event.id) ?? 0 })), when).map((event) => event.id);
    } else {
      const summaries = await getPublicTicketSummaries(
        candidates.filter((event) => event.moduleEnablements.length > 0).map((event) => ({ id: event.id, exhibitionId: event.exhibition?.id ?? null })),
      );
      ticketSummaries = summaries;
      rankedIds = sortByPrice(
        candidates.map((event) => ({ id: event.id, startDate: event.startDate, ticketSummary: summaries.get(event.id) ?? null })),
        sort === "price-low" ? "low" : "high",
        when,
      ).map((event) => event.id);
    }
    const pageIds = rankedIds.slice((page - 1) * limit, page * limit);
    const rows = await prisma.event.findMany({ where: { id: { in: pageIds } }, select: listSelect });
    const rowById = new Map(rows.map((row) => [row.id, row]));
    events = pageIds.map((id) => rowById.get(id)).filter((row): row is (typeof rows)[number] => Boolean(row));
  } else {
    // Paid Featured events come first in the default (soonest) upcoming list, a few at most, so they cannot bury the rest.
    // They are taken out of the normal order and put in front, and the paging below accounts for them.
    let featuredFirst: Array<Prisma.EventGetPayload<{ select: typeof listSelect }>> = [];
    if (sort === "soonest" && when !== "past") {
      const live = await prisma.featuredListing.findMany({
        where: { AND: [liveFeaturedWhere(), { event: { is: where } }] },
        select: { eventId: true },
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      });
      const liveIds = [...new Set(live.map((l) => l.eventId).filter((id): id is string => id !== null))];
      const firstIds = featuredTurn(liveIds, Math.min(MAX_FEATURED_FIRST, limit));
      if (firstIds.length > 0) {
        featuredFirst = await prisma.event.findMany({ where: { AND: [where, { id: { in: firstIds } }] }, select: listSelect, orderBy: { startDate: "asc" } });
      }
    }
    const skipFeatured = featuredFirst.length;
    const restWhere: Prisma.EventWhereInput = skipFeatured > 0 ? { AND: [where, { id: { notIn: featuredFirst.map((e) => e.id) } }] } : where;
    const offset = (page - 1) * limit;
    const rest = await prisma.event.findMany({
      where: restWhere,
      select: listSelect,
      // Always ends on the id: without it, events on the same day can come back in another order for page 2, so some show twice and others never.
      orderBy: sort === "newest"
        ? [{ createdAt: "desc" }, { id: "asc" }]
        : sort === "title"
          ? [{ title: "asc" }, { id: "asc" }]
          : when === "past"
            ? [{ startDate: "desc" }, { id: "asc" }]
            : [{ startDate: "asc" }, { startTime: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      skip: Math.max(0, offset - skipFeatured),
      take: page === 1 ? Math.max(0, limit - skipFeatured) : limit,
    });
    events = page === 1 ? [...featuredFirst, ...rest].slice(0, Math.max(limit, 0)) : rest;
  }
  const featuredNow = events.length
    ? new Set((await prisma.featuredListing.findMany({ where: { AND: [liveFeaturedWhere(), { eventId: { in: events.map((e) => e.id) } }] }, select: { eventId: true } })).map((l) => l.eventId))
    : new Set<string>();

  // Exhibitor discovery also shows what a stall costs and how many are left.
  const stallSummaries = exhibitorEligible
    ? await getStallSummaries(events.map((event) => event.exhibition?.id).filter((id): id is string => Boolean(id)))
    : null;
  ticketSummaries ??= await getPublicTicketSummaries(
    events.filter((event) => event.moduleEnablements.length > 0).map((event) => ({ id: event.id, exhibitionId: event.exhibition?.id ?? null })),
  );
  // Light social proof: how many people saved the event (linked exhibition saves).
  const savedIds = events.map((event) => event.exhibition?.id).filter((id): id is string => Boolean(id));
  const savedGroups = savedIds.length
    ? await prisma.savedExhibition.groupBy({ by: ["exhibitionId"], where: { exhibitionId: { in: savedIds } }, _count: { _all: true } })
    : [];
  const savedByExhibition = new Map(savedGroups.map((group) => [group.exhibitionId, group._count._all]));
  const interestGroups = events.length
    ? await prisma.eventInterest.groupBy({ by: ["eventId"], where: { eventId: { in: events.map((event) => event.id) }, choice: { not: "NOT_FOR_ME" } }, _count: { _all: true } })
    : [];
  const interestByEvent = new Map(interestGroups.map((group) => [group.eventId, group._count._all]));
  const ratingByEvent = await publicRatings(events.map((event) => event.id));
  // An event not rated yet (every upcoming one) shows its organizer's rating instead, labelled as the organizer's.
  const unrated = events.filter((event) => !ratingByEvent.has(event.id) && event.organizer);
  const ratingByOrganizer = await organizerPublicRatings([...new Set(unrated.map((event) => event.organizer!.id))]);
  const publicEvents = events.map(({ moduleEnablements: _ticketing, ...event }) => ({
    ...event,
    featured: featuredNow.has(event.id),
    interestedCount: interestByEvent.get(event.id) ?? 0,
    rating: ratingByEvent.get(event.id) ?? null,
    organizerRating: !ratingByEvent.has(event.id) && event.organizer ? ratingByOrganizer.get(event.organizer.id) ?? null : null,
    savedCount: event.exhibition ? savedByExhibition.get(event.exhibition.id) ?? 0 : 0,
    ticketSummary: ticketSummaries.get(event.id) ?? null,
    physicalVenue: event.physicalVenue && event.physicalVenue.status === "active" && event.physicalVenue.archivedAt === null
      ? event.physicalVenue
      : null,
    ...(stallSummaries && event.exhibition ? { stallSummary: stallSummaries.get(event.exhibition.id) ?? { startingPrice: null, available: 0, total: 0 } } : {}),
  }));
  return res.json({ events: publicEvents, total, page, pageSize: limit });
});

// ETX-EVENT-001D.2 — public universal Event detail. Keep the response
// intentionally public-safe and return 404 for every non-public state so
// callers cannot distinguish a private/draft/archived Event from a missing
// one. The linked Exhibition id is a routing bridge only; Exhibition-owned
// content remains served by its existing public endpoint until the
// progressive read cutover is completed.
router.get("/events/:id", eventPageRateLimit, async (req, res) => {
  // A finished event keeps its page (COMPLETED, or PUBLISHED with its dates in the past) so
  // visitors, search engines and ticket holders can still read what happened. Selling is
  // closed separately: see eventHasEnded in the ticket and booking routes.
  const event = await prisma.event.findFirst({
    where: {
      id: req.params.id,
      status: { in: [...PUBLIC_EVENT_STATUSES] },
      visibility: "public",
      archivedAt: null,
    },
    select: {
      id: true,
      title: true,
      slug: true,
      description: true,
      eventType: true,
      categoryId: true,
      category: { select: { id: true, name: true, slug: true, description: true } },
      genre: { select: { id: true, name: true, slug: true } },
      attendanceMode: true,
      format: { select: { id: true, name: true, slug: true } },
      languages: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } },
      status: true,
      visibility: true,
      startDate: true,
      endDate: true,
      startTime: true,
      endTime: true,
      timezone: true,
      venue: true,
      city: true,
      physicalVenue: {
        select: {
          id: true, name: true, code: true, description: true, address: true, city: true, state: true, country: true, postalCode: true, latitude: true, longitude: true, status: true, archivedAt: true,
          // "Getting there": the venue's public ways in and its parking, as the organizer set them up on the venue.
          entrances: {
            where: { status: "active", archivedAt: null, isPublic: true, isEmergencyExit: false, type: { in: ["main", "secondary", "other"] } },
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            take: 12,
            select: { id: true, name: true, description: true, type: true, isAccessible: true },
          },
          parkingAreas: {
            where: { status: "active", archivedAt: null },
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            take: 12,
            select: { id: true, name: true, description: true, type: true, totalSpaces: true, accessibleSpaces: true, evChargingSpaces: true },
          },
        },
      },
      transitInfo: true,
      parkingInfo: true,
      coverImageUrl: true,
      refundPolicy: true,
      refundCutoffHours: true,
      ageLimit: true,
      terms: true,
      seoTitle: true,
      seoDescription: true,
      seoImageUrl: true,
      organizer: { select: { id: true, name: true, slug: true, logoUrl: true, description: true, website: true, city: true, state: true, country: true, publicEmail: true, publicPhone: true, kycStatus: true, publicProfileEnabled: true } },
      moduleEnablements: { where: { enabled: true }, select: { moduleType: true, config: true } },
      exhibition: { select: { id: true } },
    },
  });

  if (!event) {
    // A link people already have must say the event was called off, not look as if it never existed.
    const cancelled = await prisma.event.findFirst({
      where: { id: req.params.id, status: "CANCELLED", visibility: "public", archivedAt: null, moderationHeldAt: null },
      select: { title: true },
    });
    if (cancelled) return res.status(404).json({ error: "This event was cancelled", code: "EVENT_CANCELLED", title: cancelled.title });
    return res.status(404).json({ error: "Event not found" });
  }
  const { kycStatus: organizerKyc, publicProfileEnabled: organizerPagePublic, ...organizerPublicFields } = event.organizer;
  // The page's "View organizer" link and Follow button need a public organizer page; without one both led to a 404.
  const organizerPublic = { ...organizerPublicFields, slug: organizerPagePublic ? organizerPublicFields.slug : null };
  const [interestedCount, followerCount, madeWithBadge, ratings, testimonials, expoPass] = await Promise.all([
    prisma.eventInterest.count({ where: { eventId: event.id, choice: { not: "NOT_FOR_ME" } } }),
    prisma.organizerFollow.count({ where: { organizerId: event.organizer.id } }),
    showsMadeWithBadge(event.organizer.id),
    publicRatings([event.id]),
    publicTestimonials(event.id),
    publicPass(event.id),
  ]);
  const publicEvent = {
    ...event,
    interestedCount,
    // The average rating, only when the organizer shows it and enough people answered.
    rating: ratings.get(event.id) ?? null,
    // "What people said": only comments the organizer picked, with first name and last initial.
    testimonials,
    // Stamps to collect at the stalls and the offers they open, while the organizer runs an Expo Pass.
    expoPass,
    // Only a yes/no badge is public; the KYC status itself stays private.
    organizer: { ...organizerPublic, verified: organizerKyc === "verified", followerCount },
    // Free plan only. A yes/no flag: the plan itself is not exposed.
    madeWithBadge,
    physicalVenue: event.physicalVenue && event.physicalVenue.status === "active" && event.physicalVenue.archivedAt === null
      ? event.physicalVenue
      : null,
  };
  return res.json({ event: publicEvent, linkedExhibitionId: event.exhibition?.id ?? null, ended: eventHasEnded(event) });
});


// Cities with upcoming public events, with how many, for the events page's city filter. Visitors only ever see
// cities that have something to find.
router.get("/event-cities", publicSearchRateLimit, async (_req, res) => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const groups = await prisma.event.groupBy({
    by: ["city"],
    where: {
      status: "PUBLISHED",
      visibility: "public",
      archivedAt: null,
      city: { not: null },
      OR: [{ endDate: null }, { endDate: { gte: today } }],
    },
    _count: { _all: true },
    orderBy: { city: "asc" },
    take: 500,
  });
  // "Bangalore" and "bangalore " are one city to a visitor; keep the first spelling and add the counts.
  const merged = new Map<string, { city: string; count: number }>();
  for (const group of groups) {
    const city = group.city?.trim();
    if (!city) continue;
    const key = city.toLowerCase();
    const existing = merged.get(key);
    if (existing) existing.count += group._count._all;
    else merged.set(key, { city, count: group._count._all });
  }
  res.set("Cache-Control", "public, max-age=120");
  res.json({ cities: Array.from(merged.values()) });
});

// Cities of organizers listed in "Find organizers", with how many, for its city filter. Uses the organizer's own city,
// so an organizer with nothing upcoming can still be found by city.
router.get("/organizer-cities", publicSearchRateLimit, async (_req, res) => {
  const groups = await prisma.organizer.groupBy({
    by: ["city"],
    where: { publicProfileEnabled: true, suspended: false, city: { not: null } },
    _count: { _all: true },
    orderBy: { city: "asc" },
    take: 500,
  });
  const merged = new Map<string, { city: string; count: number }>();
  for (const group of groups) {
    const city = group.city?.trim();
    if (!city) continue;
    const key = city.toLowerCase();
    const existing = merged.get(key);
    if (existing) existing.count += group._count._all;
    else merged.set(key, { city, count: group._count._all });
  }
  res.set("Cache-Control", "public, max-age=120");
  res.json({ cities: Array.from(merged.values()) });
});

// Exhibitor discovery filter options, derived from what can actually be applied to: states
// of active venues, cities, and the bookable stall price range. Public and read-only.
router.get("/event-filters", publicSearchRateLimit, async (_req, res) => {
  const eligible = {
    status: "PUBLISHED" as const,
    visibility: "public" as const,
    archivedAt: null,
    OR: [
      { eventType: "EXHIBITION" as const, exhibition: { isNot: null } },
      { eventType: { not: "EXHIBITION" as const }, exhibition: { is: null }, moduleEnablements: { some: { moduleType: "EXHIBITORS" as const, enabled: true } } },
    ],
  };
  const [cities, venues, price] = await Promise.all([
    prisma.event.findMany({ where: { ...eligible, city: { not: null } }, distinct: ["city"], select: { city: true }, orderBy: { city: "asc" }, take: 200 }),
    prisma.event.findMany({ where: { ...eligible, physicalVenue: { is: { status: "active", archivedAt: null, state: { not: null } } } }, select: { physicalVenue: { select: { state: true } } }, take: 1000 }),
    prisma.stall.aggregate({ where: { status: "available", exhibition: { event: { is: eligible } } }, _min: { price: true }, _max: { price: true } }),
  ]);
  const states = [...new Set(venues.map((row) => row.physicalVenue?.state?.trim()).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));
  res.json({
    cities: cities.map((row) => row.city).filter((value): value is string => Boolean(value)),
    states,
    priceBounds: { min: price._min.price === null ? null : Number(price._min.price), max: price._max.price === null ? null : Number(price._max.price) },
  });
});

// Stall inventory for one public event, grouped by stall type and size. Only events that sell
// stalls (a linked Exhibition) have any; others return an empty summary. Same visibility gate
// as the event detail, so a draft/private/archived event is indistinguishable from a missing one.
router.get("/events/:id/stalls-summary", eventPageRateLimit, async (req, res) => {
  const event = await prisma.event.findFirst({
    where: { id: req.params.id, status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public", archivedAt: null },
    select: { exhibition: { select: { id: true } } },
  });
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (!event.exhibition) return res.json({ summary: { startingPrice: null, available: 0, total: 0 }, types: [] });
  return res.json(await getStallTypeSummary(event.exhibition.id));
});

const publicEventTicketsRateLimit = eventPageRateLimit;

router.get("/events/:id/venue-maps", eventPageRateLimit, async (req, res) => {
  const event = await prisma.event.findFirst({
    where: {
      id: req.params.id,
      status: { in: [...PUBLIC_EVENT_STATUSES] },
      visibility: "public",
      archivedAt: null,
      venueId: { not: null },
      moduleEnablements: { some: { moduleType: "FLOOR_PLAN", enabled: true } },
    },
    select: {
      id: true,
      venueId: true,
      physicalVenue: {
        select: {
          id: true,
          name: true,
          city: true,
          state: true,
          country: true,
          status: true,
          archivedAt: true,
        },
      },
    },
  });

  if (!event || !event.physicalVenue || event.physicalVenue.status !== "active" || event.physicalVenue.archivedAt !== null) {
    return res.status(404).json({ error: "Event venue map not found" });
  }

  const maps = await prisma.venueMap.findMany({
    where: {
      venueId: event.venueId!,
      status: "published",
      archivedAt: null,
    },
    orderBy: [{ floorId: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      description: true,
      backgroundUrl: true,
      canvasWidth: true,
      canvasHeight: true,
      version: true,
      publishedAt: true,
      floor: { select: { id: true, name: true, code: true, level: true } },
      objects: {
        where: { isVisible: true },
        orderBy: [{ zIndex: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          type: true,
          label: true,
          description: true,
          spaceId: true,
          zoneId: true,
          entranceId: true,
          x: true,
          y: true,
          width: true,
          height: true,
          rotation: true,
          zIndex: true,
          isVisible: true,
        },
      },
    },
  });

  return res.json({
    event: { id: event.id },
    venue: event.physicalVenue,
    maps,
  });
});

/** `?group=`: the link of a group of friends, for which its own kept seats are free. */
const groupTokenOf = (req: Request) => (typeof req.query.group === "string" ? req.query.group.slice(0, 100) : undefined);

router.get("/events/:id/seats", seatMapRateLimit, async (req, res) => {
  const map = await publicSeatMap(req.params.id, groupTokenOf(req));
  if (!map) return res.status(404).json({ error: "Event ticketing not found" });
  return res.json(map);
});

/** Only which seats are free, for a map that is already open; `version` changes when the hall itself does. */
router.get("/events/:id/seats/state", seatStateRateLimit, async (req, res) => {
  const groupToken = groupTokenOf(req);
  const state = await (groupToken ? groupSeatState(req.params.id, groupToken) : publicSeatState(req.params.id));
  if (!state) return res.status(404).json({ error: "Event ticketing not found" });
  return res.json(state);
});

router.get("/events/:id/tickets", publicEventTicketsRateLimit, async (req, res) => {
  const tickets = await publicEventTickets(req.params.id, groupTokenOf(req));
  return tickets ? res.json(tickets) : res.status(404).json({ error: "Event ticketing not found" });
});

/** What a buyer sees of an event's tickets, or null when the event sells none in public. The website embed shows the same. */
export async function publicEventTickets(eventId: string, groupToken?: string) {
  const event = await prisma.event.findFirst({
    where: {
      id: eventId,
      status: { in: [...PUBLIC_EVENT_STATUSES] },
      visibility: "public",
      archivedAt: null,
      moduleEnablements: { some: { moduleType: "TICKETING", enabled: true } },
    },
    select: {
      id: true,
      organizerId: true,
      title: true,
      eventType: true,
      status: true,
      visibility: true,
      archivedAt: true,
      moduleEnablements: {
        where: { moduleType: "TICKETING", enabled: true },
        select: { id: true },
      },
      startDate: true,
      endDate: true,
      startTime: true,
      ticketLineEnabled: true,
      refundCutoffHours: true,
      timezone: true,
      venue: true,
      city: true,
      physicalVenue: { select: { id: true, name: true, code: true, description: true, address: true, city: true, state: true, country: true, postalCode: true, status: true, archivedAt: true } },
      coverImageUrl: true,
      exhibition: {
        select: {
          id: true,
          eventId: true,
          status: true,
          visibility: true,
          ticketTypes: {
            where: { visible: true },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: { id: true, name: true, price: true, quantity: true, description: true, allDays: true, saleStartsAt: true, saleEndsAt: true },
          },
        },
      },
      ticketTypes: {
        where: {
          status: "ACTIVE",
          OR: [
            { saleStartsAt: null },
            { saleStartsAt: { lte: new Date() } },
          ],
          AND: [
            {
              OR: [
                { saleEndsAt: null },
                { saleEndsAt: { gt: new Date() } },
              ],
            },
          ],
        },
        orderBy: [{ sortOrder: "asc" }, { price: "asc" }],
        select: {
          id: true,
          legacyTicketTypeId: true,
          name: true,
          description: true,
          price: true,
          currency: true,
          capacity: true,
          maxPerOrder: true,
          maxPerAttendee: true,
          accessZones: true,
          lowStockPercent: true,
          _count: { select: { seats: true } },
          saleStartsAt: true,
          saleEndsAt: true,
          sortOrder: true,
        },
      },
    },
  });

  if (!event) return null;

  // Tickets are never sold after the event. The page still loads so the checkout screen can
  // say so plainly, instead of showing "not found" for an event the visitor just looked at.
  if (eventHasEnded(event)) {
    return {
      event: {
        id: event.id,
        title: event.title,
        startDate: event.startDate,
        endDate: event.endDate,
        timezone: event.timezone,
        venue: event.venue,
        city: event.city,
        physicalVenue: null,
        coverImageUrl: event.coverImageUrl,
      },
      ticketTypes: [],
      legacyExhibitionId: null,
      linkedEventCheckoutEnabled: false,
      ended: true,
    };
  }

  // The Event catalog remains canonical for linked Exhibitions while
  // preserving each legacy TicketType id for history and compatibility.
  // New purchases may use Event reservations/orders only when both server
  // flags are enabled and every visible legacy ticket maps to this Event;
  // otherwise the visitor is sent back through the legacy BookingFlow.
  if (event.exhibition) {
    // As for other events, a type outside its sale window is not listed.
    const onSaleTypes = event.exhibition.ticketTypes.filter((ticket) => isWithinSaleWindow({ ...ticket, status: "ACTIVE" }));
    const legacyTickets = await withRemainingStock(onSaleTypes, event.id);
    const ticketTypes = legacyTickets.map((ticket, index) => ({
      id: ticket.id,
      eventTicketTypeId: ticket.eventTicketTypeId,
      name: ticket.name,
      description: ticket.description,
      price: ticket.price,
      currency: "INR",
      capacity: ticket.quantity,
      maxPerOrder: 10,
      maxPerAttendee: null,
      allDays: ticket.allDays,
      saleStartsAt: ticket.saleStartsAt,
      saleEndsAt: ticket.saleEndsAt,
      sortOrder: index,
      remaining: ticket.remaining,
      soldOut: ticket.remaining <= 0,
    }));

    const linkedEventCheckoutEnabled = Boolean(
      event.eventType === "EXHIBITION" &&
      event.status === "PUBLISHED" &&
      event.visibility === "public" &&
      event.archivedAt === null &&
      event.moduleEnablements.length > 0 &&
      event.exhibition.eventId === event.id &&
      event.exhibition.status === "live" &&
      event.exhibition.visibility === "public" &&
      ticketTypes.length > 0 &&
      ticketTypes.every((ticket) => ticket.eventTicketTypeId)
    );
    const publicPhysicalVenue = event.physicalVenue && event.physicalVenue.status === "active" && event.physicalVenue.archivedAt === null
      ? event.physicalVenue
      : null;
    return {
      event: {
        id: event.id,
        title: event.title,
        startDate: event.startDate,
        endDate: event.endDate,
        timezone: event.timezone,
        venue: event.venue,
        city: event.city,
        physicalVenue: publicPhysicalVenue,
        coverImageUrl: event.coverImageUrl,
        refundCutoffHours: event.refundCutoffHours,
      },
      ticketTypes,
      legacyExhibitionId: event.exhibition.id,
      linkedEventCheckoutEnabled,
      checkoutQuestions: await listCheckoutQuestions(prisma, event.id),
      /** "N or more tickets, X% off", applied automatically at checkout. */
      groupDiscounts: await listGroupTiers(prisma, event.id),
      /** When the next ticket type goes on sale, for "Sales open ..." while nothing is on sale yet. */
      nextSaleStartsAt: await nextSaleStart(event.id),
      ...(await paymentFields(event.organizerId)),
      ticketLine: event.ticketLineEnabled,
    };
  }

  const now = new Date();
  const groupId = await openGroupId(prisma, event.id, groupToken, now);
  const tickets = await Promise.all(event.ticketTypes.map(async (ticket) => {
    await prisma.eventTicketReservation.updateMany({
      where: { eventTicketTypeId: ticket.id, status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED" },
    });

    const usage = await getTicketInventoryUsage(prisma, {
      legacyTicketTypeId: ticket.legacyTicketTypeId,
      eventTicketTypeId: ticket.id,
    }, now, groupId);
    const remaining = ticket.capacity - usage.totalConsumedQuantity;
    const { _count, lowStockPercent, ...publicTicket } = ticket;
    return {
      ...publicTicket,
      /** The organizer's "Filling fast" rule, decided here so the label can't be faked in the browser. */
      lowStock: remaining > 0 && lowStockPercent > 0 && remaining * 100 <= ticket.capacity * lowStockPercent,
      /** Sold by choosing a seat on the seat map. */
      seated: _count.seats > 0,
      remaining: Math.max(0, remaining),
      soldOut: remaining <= 0,
    };
  }));

  const publicPhysicalVenue = event.physicalVenue && event.physicalVenue.status === "active" && event.physicalVenue.archivedAt === null
    ? event.physicalVenue
    : null;
  return {
    event: {
      id: event.id,
      title: event.title,
      startDate: event.startDate,
      endDate: event.endDate,
      timezone: event.timezone,
      venue: event.venue,
      city: event.city,
      physicalVenue: publicPhysicalVenue,
      coverImageUrl: event.coverImageUrl,
      refundCutoffHours: event.refundCutoffHours,
    },
    ticketTypes: tickets,
    legacyExhibitionId: null,
    linkedEventCheckoutEnabled: false,
    checkoutQuestions: await listCheckoutQuestions(prisma, event.id),
    /** "N or more tickets, X% off", applied automatically at checkout. */
    groupDiscounts: await listGroupTiers(prisma, event.id),
    /** When the next ticket type goes on sale, for "Sales open ..." while nothing is on sale yet. */
    nextSaleStartsAt: await nextSaleStart(event.id),
    ...(await paymentFields(event.organizerId)),
    /** Buyers go through the waiting line (lib/saleLine.ts). */
    ticketLine: event.ticketLineEnabled,
  };
}

/** The earliest sale start still ahead among the event's active ticket types, or null. */
async function nextSaleStart(eventId: string) {
  const next = await prisma.eventTicketType.findFirst({
    where: { eventId, status: "ACTIVE", saleStartsAt: { gt: new Date() } },
    orderBy: { saleStartsAt: "asc" },
    select: { saleStartsAt: true },
  });
  return next?.saleStartsAt ?? null;
}

/**
 * How buyers can pay this organizer, and whether paid tickets can be bought at all. With no
 * connected account and no direct UPI (in production), paid ticket types are shown as not on
 * sale yet instead of letting the buyer reach a payment step that refuses them. Free tickets
 * are unaffected.
 */
async function paymentFields(organizerId: string) {
  const paymentOptions = await checkoutPaymentOptions(organizerId);
  return { paymentOptions, paidTicketsOnSale: canTakePaidOrders(paymentOptions) };
}

export default router;
