import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { eventMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { MAX_LIVE_BANNERS, dayBoundary, eventCanBePromoted, liveBannerWhere } from "../lib/homepageBanners";

// Platform admins review homepage banner requests. Global, so Super Admin only (same convention as the city catalogue).
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const SELECT = {
  id: true,
  organizerId: true,
  eventId: true,
  imageUrl: true,
  altText: true,
  status: true,
  startsAt: true,
  endsAt: true,
  sortOrder: true,
  requestNote: true,
  reviewNote: true,
  reviewedAt: true,
  createdAt: true,
  organizer: { select: { id: true, name: true } },
  event: { select: { id: true, title: true, status: true, visibility: true, archivedAt: true, endDate: true } },
} as const;

const listQuery = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "PAUSED", "WITHDRAWN", "ALL"]).default("PENDING"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

router.get("/", async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { status, page, limit } = parsed.data;
  const where = status === "ALL" ? {} : { status };
  const [banners, total, pending, live] = await Promise.all([
    prisma.homepageBanner.findMany({ where, orderBy: [{ sortOrder: "asc" }, { startsAt: "asc" }], skip: (page - 1) * limit, take: limit, select: SELECT }),
    prisma.homepageBanner.count({ where }),
    prisma.homepageBanner.count({ where: { status: "PENDING" } }),
    prisma.homepageBanner.count({ where: liveBannerWhere() }),
  ]);
  return res.json({ banners, total, page, pageSize: limit, pending, live, maxLive: MAX_LIVE_BANNERS });
});

const reviewSchema = z
  .object({
    status: z.enum(["APPROVED", "REJECTED", "PAUSED"]).optional(),
    reviewNote: z.string().trim().max(500).nullable().optional(),
    startsOn: z.string().trim().max(10).optional(),
    endsOn: z.string().trim().max(10).optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change." });

router.patch("/:id", eventMutationRateLimit, async (req, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const existing = await prisma.homepageBanner.findUnique({ where: { id: req.params.id }, select: SELECT });
  if (!existing) return res.status(404).json({ error: "Banner not found" });
  if (existing.status === "WITHDRAWN") return res.status(409).json({ error: "The organizer withdrew this request." });

  const data: Record<string, unknown> = {};
  let startsAt = existing.startsAt;
  let endsAt = existing.endsAt;
  if (parsed.data.startsOn !== undefined) {
    const d = dayBoundary(parsed.data.startsOn, "start");
    if (!d) return res.status(400).json({ error: "Choose a valid start date." });
    startsAt = d;
  }
  if (parsed.data.endsOn !== undefined) {
    const d = dayBoundary(parsed.data.endsOn, "end");
    if (!d) return res.status(400).json({ error: "Choose a valid end date." });
    endsAt = d;
  }
  if (endsAt.getTime() <= startsAt.getTime()) return res.status(400).json({ error: "The end must be after the start." });
  if (startsAt !== existing.startsAt) data.startsAt = startsAt;
  if (endsAt !== existing.endsAt) data.endsAt = endsAt;
  if (parsed.data.sortOrder !== undefined) data.sortOrder = parsed.data.sortOrder;
  if (parsed.data.reviewNote !== undefined) data.reviewNote = parsed.data.reviewNote || null;

  const nextStatus = parsed.data.status ?? existing.status;
  if (parsed.data.status) {
    data.status = parsed.data.status;
    data.reviewedById = req.user!.id;
    data.reviewedAt = new Date();
  }

  // Approving (or re-approving) must be for an event that can still be promoted, and must not push the live slider over its cap.
  if (nextStatus === "APPROVED") {
    if (!eventCanBePromoted(existing.event)) return res.status(409).json({ error: "This event is no longer public and published, so it can't be promoted." });
    const now = new Date();
    const liveNow = startsAt.getTime() <= now.getTime() && endsAt.getTime() > now.getTime();
    if (liveNow) {
      const othersLive = await prisma.homepageBanner.count({ where: { ...liveBannerWhere(now), NOT: { id: existing.id } } });
      if (othersLive >= MAX_LIVE_BANNERS) {
        return res.status(409).json({ error: `${MAX_LIVE_BANNERS} banners are already live. Pause one first, or start this one later.` });
      }
    }
  }

  const banner = await prisma.homepageBanner.update({ where: { id: existing.id }, data, select: SELECT });
  await logAudit({
    actorUserId: req.user!.id,
    action: "homepage_banner.reviewed",
    entityType: "HomepageBanner",
    entityId: existing.id,
    metadata: { organizerId: existing.organizerId, eventId: existing.eventId, from: existing.status, to: banner.status, startsAt: banner.startsAt.toISOString(), endsAt: banner.endsAt.toISOString() },
  });
  return res.json({ banner });
});

export default router;
