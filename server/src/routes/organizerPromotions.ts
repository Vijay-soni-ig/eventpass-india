import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import type { User } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { uploadHomepageBanner, fileUrl, handleUpload } from "../middleware/upload";
import { eventMutationRateLimit, uploadRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { deleteStoredFile, privateStoredFileReference } from "../lib/storage";
import { logAudit } from "../lib/audit";
import { MAX_OPEN_REQUESTS_PER_ORGANIZER, bannerWindow, eventCanBePromoted, openRequestWhere } from "../lib/homepageBanners";

// Organizers ask for a homepage slider spot for one of their live events. Nothing shows until a platform admin
// approves the request (routes/platformBanners.ts), and it stops showing the moment the event is no longer public.
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const BANNER_SELECT = {
  id: true,
  organizerId: true,
  eventId: true,
  imageUrl: true,
  altText: true,
  status: true,
  startsAt: true,
  endsAt: true,
  requestNote: true,
  reviewNote: true,
  reviewedAt: true,
  createdAt: true,
  event: { select: { id: true, title: true } },
} as const;

async function manageableOrganizerIds(user: User): Promise<string[]> {
  return organizerIdsWithPermission(user, "event:update");
}

async function requirePromoteBeforeUpload(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await manageableOrganizerIds(req.user!)).length === 0) {
      return res.status(403).json({ error: "You do not have permission to promote this organizer's events" });
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

router.get("/", async (req, res) => {
  const ids = await organizerIdsWithPermission(req.user!, "event:view");
  if (ids.length === 0) return res.json({ banners: [] });
  const banners = await prisma.homepageBanner.findMany({
    where: { organizerId: { in: ids } },
    orderBy: { createdAt: "desc" },
    select: BANNER_SELECT,
    take: 100,
  });
  return res.json({ banners });
});

// Events that can be promoted right now.
router.get("/eligible-events", async (req, res) => {
  const ids = await manageableOrganizerIds(req.user!);
  if (ids.length === 0) return res.json({ events: [] });
  const now = new Date();
  const events = await prisma.event.findMany({
    where: {
      organizerId: { in: ids },
      status: "PUBLISHED",
      visibility: "public",
      archivedAt: null,
      OR: [{ endDate: null }, { endDate: { gte: now } }],
    },
    orderBy: { startDate: "asc" },
    select: { id: true, title: true, startDate: true, endDate: true },
    take: 200,
  });
  return res.json({ events });
});

const createSchema = z.object({
  eventId: z.string().trim().min(1).max(128),
  startsOn: z.string().trim().min(1).max(10),
  endsOn: z.string().trim().min(1).max(10),
  note: z.string().trim().max(500).optional(),
  altText: z.string().trim().max(200).optional(),
});

router.post("/", requirePromoteBeforeUpload, uploadRateLimit, handleUpload(uploadHomepageBanner, "image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Add a banner image." });

  // The image is already stored; every refusal below must remove it again.
  const imageUrl = fileUrl(req, "homepage-banners", req.file.filename);
  const stored = privateStoredFileReference("homepage-banners", req.file.filename);
  const discard = () => deleteStoredFile(stored);
  const refuse = async (status: number, error: string) => {
    await discard();
    return res.status(status).json({ error });
  };

  const parsed = createSchema.safeParse({
    eventId: req.body?.eventId,
    startsOn: req.body?.startsOn,
    endsOn: req.body?.endsOn,
    note: req.body?.note || undefined,
    altText: req.body?.altText || undefined,
  });
  if (!parsed.success) return refuse(400, parsed.error.issues[0].message);

  const organizerIds = await manageableOrganizerIds(req.user!);
  const event = await prisma.event.findFirst({
    where: { id: parsed.data.eventId, organizerId: { in: organizerIds } },
    select: { id: true, organizerId: true, title: true, status: true, visibility: true, archivedAt: true, endDate: true },
  });
  // Another organizer's event looks exactly like a missing one.
  if (!event) return refuse(404, "Event not found");
  if (!eventCanBePromoted(event)) return refuse(409, "Only a published, public event that hasn't finished can be promoted.");

  const window = bannerWindow({ startsOn: parsed.data.startsOn, endsOn: parsed.data.endsOn, eventEndsAt: event.endDate });
  if ("error" in window) return refuse(400, window.error);

  const open = await prisma.homepageBanner.count({ where: openRequestWhere(event.organizerId) });
  if (open >= MAX_OPEN_REQUESTS_PER_ORGANIZER) {
    return refuse(409, `You can have at most ${MAX_OPEN_REQUESTS_PER_ORGANIZER} banner requests open at a time. Withdraw one or wait for it to finish.`);
  }

  try {
    const banner = await prisma.homepageBanner.create({
      data: {
        organizerId: event.organizerId,
        eventId: event.id,
        imageUrl,
        altText: parsed.data.altText || event.title,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        requestNote: parsed.data.note ?? null,
        requestedById: req.user!.id,
      },
      select: BANNER_SELECT,
    });
    await logAudit({ actorUserId: req.user!.id, action: "homepage_banner.requested", entityType: "HomepageBanner", entityId: banner.id, metadata: { organizerId: event.organizerId, eventId: event.id, startsAt: window.startsAt.toISOString(), endsAt: window.endsAt.toISOString() } });
    return res.status(201).json({ banner });
  } catch (error) {
    await discard();
    throw error;
  }
});

// Withdraw a request (or stop an approved banner). The row and its image are kept for the record.
router.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const ids = await manageableOrganizerIds(req.user!);
  const banner = await prisma.homepageBanner.findFirst({ where: { id: req.params.id, organizerId: { in: ids } }, select: { id: true, organizerId: true, status: true, imageUrl: true } });
  if (!banner) return res.status(404).json({ error: "Banner not found" });
  if (banner.status === "WITHDRAWN") return res.status(204).end();

  await prisma.homepageBanner.update({ where: { id: banner.id }, data: { status: "WITHDRAWN" } });
  await logAudit({ actorUserId: req.user!.id, action: "homepage_banner.withdrawn", entityType: "HomepageBanner", entityId: banner.id, metadata: { organizerId: banner.organizerId, previousStatus: banner.status } });
  return res.status(204).end();
});

export default router;
