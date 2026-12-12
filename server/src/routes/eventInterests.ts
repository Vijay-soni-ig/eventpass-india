import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { saveExhibitionRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { PUBLIC_EVENT_STATUSES } from "../lib/eventLifecycle";

/**
 * A visitor's "I'm interested" on a public event. The actor is the visitor, not an organizer member, so this
 * has its own prefix like saved events and organizer follows do. Only the count is ever shown to others.
 */
const router = Router();
router.use(requireAuth);

const VISIBLE = { status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public" as const, archivedAt: null };

async function state(eventId: string, userId: string) {
  const [count, mine] = await Promise.all([
    prisma.eventInterest.count({ where: { eventId } }),
    prisma.eventInterest.findUnique({ where: { eventId_userId: { eventId, userId } }, select: { id: true } }),
  ]);
  return { interested: !!mine, interestedCount: count };
}

/** The signed-in visitor's own list, newest first, for the Interested tab of their account. */
router.get("/mine", async (req, res) => {
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
  const pageSize = 12;
  const where = { userId: req.user!.id, event: VISIBLE };
  const [total, rows] = await Promise.all([
    prisma.eventInterest.count({ where }),
    prisma.eventInterest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        createdAt: true,
        event: {
          select: {
            id: true, title: true, eventType: true, coverImageUrl: true, startDate: true, endDate: true, venue: true, city: true, attendanceMode: true,
            category: { select: { name: true } },
            organizer: { select: { name: true } },
          },
        },
      },
    }),
  ]);
  return res.json({ items: rows, total, page, pageSize });
});

router.get("/:eventId", async (req, res) => {
  const event = await prisma.event.findFirst({ where: { id: req.params.eventId, ...VISIBLE }, select: { id: true } });
  if (!event) return res.status(404).json({ error: "Event not found" });
  return res.json(await state(event.id, req.user!.id));
});

router.post("/:eventId", saveExhibitionRateLimit, async (req, res) => {
  const event = await prisma.event.findFirst({ where: { id: req.params.eventId, ...VISIBLE }, select: { id: true } });
  if (!event) return res.status(404).json({ error: "Event not found" });
  try {
    await prisma.eventInterest.create({ data: { eventId: event.id, userId: req.user!.id } });
    await logAudit({ actorUserId: req.user!.id, action: "event.interested", entityType: "Event", entityId: event.id, metadata: {} });
  } catch (err) {
    // Already interested (a double tap or a race) is not an error.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }
  return res.json(await state(event.id, req.user!.id));
});

router.delete("/:eventId", saveExhibitionRateLimit, async (req, res) => {
  const { count } = await prisma.eventInterest.deleteMany({ where: { eventId: req.params.eventId, userId: req.user!.id } });
  if (count > 0) await logAudit({ actorUserId: req.user!.id, action: "event.interest_removed", entityType: "Event", entityId: req.params.eventId, metadata: {} });
  return res.json(await state(req.params.eventId, req.user!.id));
});

export default router;
