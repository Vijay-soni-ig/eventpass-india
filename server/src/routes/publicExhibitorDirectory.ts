import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { publicSearchRateLimit } from "../middleware/rateLimit";
import { liveFeaturedExhibitorWhere } from "../lib/featuredSettlement";
import { PUBLIC_EVENT_STATUSES } from "../lib/eventLifecycle";
import { localDay } from "../lib/eventDays";
import { MAX_FEATURED_FIRST, featuredTurn } from "../lib/featuredPacks";

// The public exhibitor directory. A business appears only when its owner switched it on, its KYC is verified, it is not
// suspended and it has a name. Only brand fields are returned; tax, bank, address and owner details never leave here.
const router = Router();

const MAX_PAST = 12;

const PUBLIC_SELECT = {
  id: true,
  companyName: true,
  logoUrl: true,
  website: true,
  businessType: true,
  directoryTagline: true,
  directoryCity: true,
  products: true,
  brochureUrl: true,
} as const;

/** Prisma filter for businesses that may be shown. */
export const listedBusinessWhere: Prisma.ExhibitorBusinessWhereInput = {
  directoryListed: true,
  suspended: false,
  kycWorkflowStatus: "verified",
  companyName: { not: null },
};

const listQuery = z.object({
  q: z.string().trim().max(80).optional(),
  city: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

router.get("/exhibitor-directory", publicSearchRateLimit, async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { q, city, page, limit } = parsed.data;
  const where: Prisma.ExhibitorBusinessWhereInput = {
    ...listedBusinessWhere,
    ...(q ? { OR: [{ companyName: { contains: q, mode: "insensitive" } }, { businessType: { contains: q, mode: "insensitive" } }, { directoryTagline: { contains: q, mode: "insensitive" } }, { products: { contains: q, mode: "insensitive" } }] } : {}),
    ...(city ? { directoryCity: { equals: city, mode: "insensitive" } } : {}),
  };
  // Featured exhibitors come first on the first page (a few at most); they are taken out of the normal order so none repeats.
  const live = await prisma.featuredListing.findMany({
    where: { AND: [liveFeaturedExhibitorWhere(), { exhibitorBusiness: { is: where } }] },
    select: { exhibitorBusinessId: true },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  // Everyone who paid gets the tag; when there are more of them than first places, they take turns at the top.
  const featuredSet = new Set(live.map((l) => l.exhibitorBusinessId).filter((id): id is string => id !== null));
  const featuredIds = featuredTurn([...featuredSet], Math.min(MAX_FEATURED_FIRST, limit));
  const featuredFirst = featuredIds.length > 0
    ? await prisma.exhibitorBusiness.findMany({ where: { AND: [where, { id: { in: featuredIds } }] }, select: PUBLIC_SELECT, orderBy: [{ companyName: "asc" }, { id: "asc" }] })
    : [];
  const restWhere: Prisma.ExhibitorBusinessWhereInput = featuredFirst.length > 0 ? { AND: [where, { id: { notIn: featuredFirst.map((b) => b.id) } }] } : where;
  const offset = (page - 1) * limit;
  const [total, rest] = await Promise.all([
    prisma.exhibitorBusiness.count({ where }),
    prisma.exhibitorBusiness.findMany({
      where: restWhere,
      select: PUBLIC_SELECT,
      orderBy: [{ companyName: "asc" }, { id: "asc" }],
      skip: Math.max(0, offset - featuredFirst.length),
      take: page === 1 ? Math.max(0, limit - featuredFirst.length) : limit,
    }),
  ]);
  const businesses = (page === 1 ? [...featuredFirst, ...rest] : rest).map((b) => ({ ...b, featured: featuredSet.has(b.id) }));
  return res.json({ businesses, total, page, pageSize: limit });
});

router.get("/exhibitor-directory/:id", publicSearchRateLimit, async (req, res) => {
  const business = await prisma.exhibitorBusiness.findFirst({ where: { id: req.params.id, ...listedBusinessWhere }, select: { ...PUBLIC_SELECT, _count: { select: { follows: true } } } });
  if (!business) return res.status(404).json({ error: "Exhibitor not found" });
  // Public expos where their place is confirmed. An application, or a stall not paid yet, is between them and the organizer.
  const event = { status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public" as const, archivedAt: null };
  const eventSelect = { id: true, title: true, startDate: true, endDate: true, city: true, venue: true } as const;
  const [inHalls, others] = await Promise.all([
    prisma.exhibitionExhibitor.findMany({
      where: { exhibitorBusinessId: business.id, status: "confirmed", exhibition: { event: { is: event } } },
      select: { stalls: { where: { status: "sold" }, select: { code: true }, orderBy: { code: "asc" } }, exhibition: { select: { event: { select: eventSelect } } } },
      orderBy: { confirmedAt: "desc" },
      take: 200,
    }),
    prisma.eventExhibitorParticipation.findMany({ where: { exhibitorBusinessId: business.id, status: "CONFIRMED", event }, select: { event: { select: eventSelect } }, orderBy: { confirmedAt: "desc" }, take: 200 }),
  ]);
  const byId = new Map<string, { id: string; title: string; startDate: Date | null; endDate: Date | null; city: string | null; venue: string | null; stalls: string[] }>();
  for (const row of others) byId.set(row.event.id, { ...row.event, stalls: [] });
  for (const row of inHalls) if (row.exhibition.event) byId.set(row.exhibition.event.id, { ...row.exhibition.event, stalls: row.stalls.map((stall) => stall.code).filter((code): code is string => !!code) });
  // Dates are whole days, so an expo is still on during its last day.
  const today = new Date(`${localDay(new Date(), "Asia/Kolkata")}T00:00:00.000Z`).getTime();
  const over = (e: { startDate: Date | null; endDate: Date | null }) => { const last = e.endDate ?? e.startDate; return !!last && last.getTime() < today; };
  const all = [...byId.values()].sort((a, b) => (a.startDate?.getTime() ?? 0) - (b.startDate?.getTime() ?? 0));
  const events = all.filter((e) => !over(e));
  const pastEvents = all.filter(over).reverse().slice(0, MAX_PAST);
  const featured = (await prisma.featuredListing.count({ where: { AND: [liveFeaturedExhibitorWhere(), { exhibitorBusinessId: business.id }] } })) > 0;
  const { _count, ...brand } = business;
  return res.json({ business: { ...brand, featured, followerCount: _count.follows }, events, pastEvents });
});

export default router;
