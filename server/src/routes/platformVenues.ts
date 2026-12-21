import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";

/** Read-only list of every organizer's venues, so the platform team can find a venue and see who owns it. */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const query = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(["active", "inactive", "archived"]).optional(),
  organizerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

router.get("/", async (req, res) => {
  const parsed = query.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, status, organizerId, page, limit } = parsed.data;
  const where = {
    ...(status ? { status } : {}),
    ...(organizerId ? { organizerId } : {}),
    ...(search ? { OR: [
      { name: { contains: search, mode: "insensitive" as const } },
      { city: { contains: search, mode: "insensitive" as const } },
      { address: { contains: search, mode: "insensitive" as const } },
    ] } : {}),
  };
  const [venues, total] = await Promise.all([
    prisma.venue.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true, name: true, city: true, state: true, address: true, status: true, archivedAt: true, createdAt: true,
        organizer: { select: { id: true, name: true } },
        _count: { select: { events: true } },
      },
    }),
    prisma.venue.count({ where }),
  ]);
  res.json({ venues, total, page, pageSize: limit });
});

const editSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  address: z.string().trim().max(300).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  state: z.string().trim().max(120).nullable().optional(),
  status: z.enum(["active", "inactive", "archived"]).optional(),
  reason: z.string().trim().min(5, "Say why this is being changed (at least 5 characters)").max(300),
}).strict();

/** Fix a venue's details or archive it for an organizer (wrong city, duplicate, abuse). Needs a reason; audited. */
router.patch("/:id", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = editSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { reason, ...changes } = parsed.data;
  if (Object.keys(changes).length === 0) return res.status(400).json({ error: "Nothing to change" });
  const venue = await prisma.venue.findUnique({ where: { id: req.params.id } });
  if (!venue) return res.status(404).json({ error: "Venue not found" });
  const data = { ...changes, ...(changes.status ? { archivedAt: changes.status === "archived" ? new Date() : null } : {}) };
  try {
    const updated = await prisma.venue.update({ where: { id: venue.id }, data });
    await logAudit({
      actorUserId: req.user!.id, action: "platform.venue_updated", entityType: "Venue", entityId: venue.id,
      metadata: { reason, organizerId: venue.organizerId, before: Object.fromEntries(Object.keys(changes).map((k) => [k, (venue as Record<string, unknown>)[k]])), after: changes },
    });
    res.json({ venue: { id: updated.id, name: updated.name, city: updated.city, state: updated.state, address: updated.address, status: updated.status } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return res.status(409).json({ error: "This organizer already has a venue with that name" });
    throw error;
  }
});

export default router;
