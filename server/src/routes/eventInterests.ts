import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { saveExhibitionRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { PUBLIC_EVENT_STATUSES } from "../lib/eventLifecycle";
import { isEventModuleEnabled } from "../lib/eventModuleService";
import { suggestStalls } from "../lib/stallSuggestions";

/**
 * A visitor's own answer on a public event: interested, going, or not for me. The actor is the visitor, not an
 * organizer member, so this has its own prefix like saved events and organizer follows do. Only the count of
 * people interested or going is ever shown to others.
 */
const router = Router();
router.use(requireAuth);

const VISIBLE = { status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public" as const, archivedAt: null };

async function state(eventId: string, userId: string) {
  const [count, mine] = await Promise.all([
    prisma.eventInterest.count({ where: { eventId, choice: { not: "NOT_FOR_ME" } } }),
    prisma.eventInterest.findUnique({ where: { eventId_userId: { eventId, userId } }, select: { choice: true } }),
  ]);
  return { interested: !!mine && mine.choice !== "NOT_FOR_ME", choice: mine?.choice ?? null, interestedCount: count };
}

const choiceSchema = z.enum(["INTERESTED", "GOING", "NOT_FOR_ME"]);
const SUGGESTED_STALLS = 6;

/** The signed-in visitor's own list, newest first, for My interests. Without ?choice: interested and going. */
router.get("/mine", async (req, res) => {
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
  const pageSize = 12;
  const choice = req.query.choice === undefined ? null : choiceSchema.safeParse(req.query.choice);
  if (choice && !choice.success) return res.status(400).json({ error: "Choose Interested, Going or Not for me" });
  const where = { userId: req.user!.id, event: VISIBLE, choice: choice ? choice.data : { not: "NOT_FOR_ME" as const } };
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
        choice: true,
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

/**
 * Stalls at this expo that show what the visitor looks for. Only confirmed exhibitors, only what is already on the
 * public page, and the reason (the product that matched) comes with each.
 */
router.get("/:eventId/stalls", async (req, res) => {
  const event = await prisma.event.findFirst({ where: { id: req.params.eventId, ...VISIBLE }, select: { id: true, exhibition: { select: { id: true } } } });
  if (!event) return res.status(404).json({ error: "Event not found" });
  const preference = await prisma.visitorPreference.findUnique({ where: { userId: req.user!.id }, select: { lookingFor: true } });
  const lookingFor = preference?.lookingFor ?? [];
  if (!event.exhibition || !(await isEventModuleEnabled(event.id, "EXHIBITORS"))) return res.json({ lookingFor, exhibitors: 0, stalls: [] });
  const where = { exhibitionId: event.exhibition.id, status: "confirmed" as const, business: { suspended: false } };
  const exhibitors = await prisma.exhibitionExhibitor.count({ where });
  if (exhibitors === 0 || lookingFor.length === 0) return res.json({ lookingFor, exhibitors, stalls: [] });
  const rows = await prisma.exhibitionExhibitor.findMany({
    where,
    orderBy: [{ confirmedAt: "asc" }, { id: "asc" }],
    take: 2000,
    select: {
      id: true,
      boothNumber: true,
      business: { select: { companyName: true, businessType: true, products: true, logoUrl: true, id: true, directoryListed: true, kycWorkflowStatus: true } },
      stalls: { where: { status: "sold" }, select: { id: true, code: true }, orderBy: { code: "asc" }, take: 1 },
    },
  });
  const candidates = rows.map(({ business: { id: businessId, directoryListed, kycWorkflowStatus, ...business }, stalls, ...row }) => ({
    ...row,
    ...business,
    // Their own public page, when they have one.
    pageId: directoryListed && kycWorkflowStatus === "verified" ? businessId : null,
    stall: stalls[0] ?? null,
  }));
  return res.json({ lookingFor, exhibitors, stalls: suggestStalls(lookingFor, candidates, SUGGESTED_STALLS) });
});

router.post("/:eventId", saveExhibitionRateLimit, async (req, res) => {
  const event = await prisma.event.findFirst({ where: { id: req.params.eventId, ...VISIBLE }, select: { id: true } });
  if (!event) return res.status(404).json({ error: "Event not found" });
  const choice = choiceSchema.default("INTERESTED").safeParse(req.body?.choice);
  if (!choice.success) return res.status(400).json({ error: "Choose Interested, Going or Not for me" });
  const key = { eventId_userId: { eventId: event.id, userId: req.user!.id } };
  const before = await prisma.eventInterest.findUnique({ where: key, select: { choice: true } });
  // The same answer again (a double tap) changes nothing.
  if (before?.choice !== choice.data) {
    await prisma.eventInterest.upsert({ where: key, create: { eventId: event.id, userId: req.user!.id, choice: choice.data }, update: { choice: choice.data } });
    await logAudit({ actorUserId: req.user!.id, action: "event.interested", entityType: "Event", entityId: event.id, metadata: { choice: choice.data } });
  }
  return res.json(await state(event.id, req.user!.id));
});

router.delete("/:eventId", saveExhibitionRateLimit, async (req, res) => {
  const { count } = await prisma.eventInterest.deleteMany({ where: { eventId: req.params.eventId, userId: req.user!.id } });
  if (count > 0) await logAudit({ actorUserId: req.user!.id, action: "event.interest_removed", entityType: "Event", entityId: req.params.eventId, metadata: {} });
  return res.json(await state(req.params.eventId, req.user!.id));
});

export default router;
