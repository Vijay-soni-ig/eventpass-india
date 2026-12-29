import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { httpUrl } from "../lib/httpUrl";
import { logAudit } from "../lib/audit";
import { freeListingSlug, isoDay, todayInIndia } from "../lib/expoCalendar";
import { CHECKED_ON, STARTER_EXPOS } from "../lib/expoStarterList";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { eventMutationRateLimit } from "../middleware/rateLimit";

/** Admin side of the expo calendar. Listings are archived, never deleted. */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

/** Dates move. After this many days without a look, a listing is shown as due for a check. */
export const CHECK_AFTER_DAYS = 45;

const include = {
  category: { select: { id: true, name: true } },
  event: { select: { id: true, title: true, status: true } },
} satisfies Prisma.ExpoListingInclude;
type Row = Prisma.ExpoListingGetPayload<{ include: typeof include }>;

const dto = (l: Row) => ({
  id: l.id, slug: l.slug, name: l.name, startDate: isoDay(l.startDate), endDate: isoDay(l.endDate), venue: l.venue, city: l.city, state: l.state,
  organizerName: l.organizerName, summary: l.summary, officialUrl: l.officialUrl, sourceUrl: l.sourceUrl, checkedAt: isoDay(l.checkedAt),
  status: l.status, category: l.category, event: l.event,
});

const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  view: z.enum(["published", "draft", "due", "ended", "archived"]).default("published"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

function viewWhere(view: z.infer<typeof listQuery>["view"], today: Date): Prisma.ExpoListingWhereInput {
  const staleBefore = new Date(today.getTime() - CHECK_AFTER_DAYS * 86_400_000);
  if (view === "archived") return { status: "ARCHIVED" };
  if (view === "ended") return { status: { not: "ARCHIVED" }, endDate: { lt: today } };
  if (view === "draft") return { status: "DRAFT", endDate: { gte: today } };
  if (view === "due") return { status: "PUBLISHED", endDate: { gte: today }, checkedAt: { lt: staleBefore } };
  return { status: "PUBLISHED", endDate: { gte: today } };
}

router.get("/", async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, view, page, limit } = parsed.data;
  const today = todayInIndia();
  const where: Prisma.ExpoListingWhereInput = {
    AND: [viewWhere(view, today), search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { city: { contains: search, mode: "insensitive" } }, { organizerName: { contains: search, mode: "insensitive" } }] } : {}],
  };
  const [rows, total, published, draft, due, starterTaken] = await Promise.all([
    prisma.expoListing.findMany({ where, include, orderBy: [{ startDate: view === "ended" ? "desc" : "asc" }, { name: "asc" }], skip: (page - 1) * limit, take: limit }),
    prisma.expoListing.count({ where }),
    prisma.expoListing.count({ where: viewWhere("published", today) }),
    prisma.expoListing.count({ where: viewWhere("draft", today) }),
    prisma.expoListing.count({ where: viewWhere("due", today) }),
    starterMissing(today),
  ]);
  res.json({ listings: rows.map(dto), total, page, pageSize: limit, counts: { published, draft, due }, starterCount: starterTaken.length });
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date").refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v), "Choose a real date").transform((v) => new Date(v));
const optional = (max: number) => z.string().trim().max(max).nullable().transform((v) => v || null);

const fields = z.object({
  name: z.string().trim().min(3, "Enter the expo's name").max(160),
  startDate: day,
  endDate: day,
  venue: optional(200),
  city: z.string().trim().min(2, "Enter the city").max(80),
  state: optional(80),
  organizerName: optional(160),
  summary: optional(600),
  officialUrl: httpUrl(500),
  sourceUrl: httpUrl(500),
  categoryId: z.string().uuid().nullable(),
});
const createSchema = fields.partial({ venue: true, state: true, organizerName: true, summary: true, categoryId: true });
const updateSchema = fields.partial().extend({
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  /** "I opened the source page today and the dates are right." */
  checkedToday: z.literal(true).optional(),
  /** The event that runs this expo on ExhibitTix, once its organizer is here. */
  eventId: z.string().uuid().nullable().optional(),
});

const datesWrong = (start: Date, end: Date) =>
  end < start ? "The last day cannot be before the first day" : end.getTime() - start.getTime() > 60 * 86_400_000 ? "An expo longer than 60 days looks like a typing mistake" : null;

async function categoryMissing(id: string | null | undefined) {
  return Boolean(id) && !(await prisma.eventCategory.findFirst({ where: { id: id!, active: true }, select: { id: true } }));
}

router.post("/", eventMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const data = parsed.data;
  const wrong = datesWrong(data.startDate, data.endDate);
  if (wrong) return res.status(400).json({ error: wrong });
  if (await categoryMissing(data.categoryId)) return res.status(400).json({ error: "Choose a category from the list" });
  const twin = await prisma.expoListing.findFirst({ where: { name: { equals: data.name, mode: "insensitive" }, startDate: data.startDate, status: { not: "ARCHIVED" } }, select: { id: true } });
  if (twin) return res.status(409).json({ error: "This expo is already in the calendar with the same first day" });
  const row = await prisma.expoListing.create({ data: { ...data, slug: await freeListingSlug(data.name, data.city, data.startDate), checkedAt: todayInIndia() }, include });
  await logAudit({ actorUserId: req.user!.id, action: "expoListing.created", entityType: "ExpoListing", entityId: row.id, metadata: { name: row.name } });
  res.status(201).json({ listing: dto(row) });
});

router.patch("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await prisma.expoListing.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Listing not found" });
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { checkedToday, ...data } = parsed.data;
  const wrong = datesWrong(data.startDate ?? existing.startDate, data.endDate ?? existing.endDate);
  if (wrong) return res.status(400).json({ error: wrong });
  if (await categoryMissing(data.categoryId)) return res.status(400).json({ error: "Choose a category from the list" });
  if (data.eventId) {
    const event = await prisma.event.findUnique({ where: { id: data.eventId }, select: { id: true, expoListing: { select: { id: true } } } });
    if (!event) return res.status(400).json({ error: "We could not find that event" });
    if (event.expoListing && event.expoListing.id !== existing.id) return res.status(409).json({ error: "That event is already linked to another listing" });
  }
  const row = await prisma.expoListing.update({ where: { id: existing.id }, data: { ...data, ...(checkedToday ? { checkedAt: todayInIndia() } : {}) }, include });
  await logAudit({ actorUserId: req.user!.id, action: "expoListing.updated", entityType: "ExpoListing", entityId: row.id, metadata: { changedFields: Object.keys(parsed.data) } });
  res.json({ listing: dto(row) });
});

/** Starter expos that are still ahead and were never added (an archived one stays gone). */
async function starterMissing(today: Date) {
  const ahead = STARTER_EXPOS.filter((s) => new Date(s.endDate) >= today);
  const rows = await prisma.expoListing.findMany({ where: { name: { in: ahead.map((s) => s.name) } }, select: { name: true } });
  const have = new Set(rows.map((r) => r.name));
  return ahead.filter((s) => !have.has(s.name));
}

/** Adds our researched Gujarat list as drafts. Running it twice adds nothing twice. */
router.post("/starter-list", eventMutationRateLimit, async (req, res) => {
  const missing = await starterMissing(todayInIndia());
  const categories = new Map((await prisma.eventCategory.findMany({ where: { slug: { in: missing.map((s) => s.categorySlug) }, active: true }, select: { id: true, slug: true } })).map((c) => [c.slug, c.id]));
  for (const s of missing) {
    const startDate = new Date(s.startDate);
    await prisma.expoListing.create({
      data: {
        slug: await freeListingSlug(s.name, s.city, startDate), name: s.name, startDate, endDate: new Date(s.endDate), venue: s.venue, city: s.city, state: "Gujarat",
        organizerName: s.organizerName, summary: s.summary, officialUrl: s.url, sourceUrl: s.url, checkedAt: new Date(CHECKED_ON), categoryId: categories.get(s.categorySlug) ?? null,
      },
    });
  }
  if (missing.length) await logAudit({ actorUserId: req.user!.id, action: "expoListing.starterListAdded", entityType: "ExpoListing", entityId: "starter-list", metadata: { count: missing.length } });
  res.status(201).json({ added: missing.length });
});

export default router;
