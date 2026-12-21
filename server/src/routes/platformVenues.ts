import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";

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

export default router;
