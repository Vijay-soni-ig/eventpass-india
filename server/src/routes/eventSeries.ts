import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { exhibitionMutationRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { isExhibitionCreationAllowed } from "../lib/platformPolicy";
import { logAudit } from "../lib/audit";
import { copyExhibitionInTx } from "../lib/exhibitionDuplicate";
import { copyEndDate, copyName, repeatSchema } from "../lib/eventSeries";
import {
  lockOrganizerForEntitlement,
  assertCanCreateExhibition,
  assertCanCreateStall,
  EntitlementError,
  sendEntitlementError,
  logTrialConsumed,
  logEntitlementBlocked,
} from "../lib/entitlementService";

const router = Router();
router.use(requireAuth, requireOrganizerAccess);

/**
 * "Repeat this exhibition": one draft copy per date (optionally in another city), all grouped into one
 * series with the original, so a weekly workshop or a multi-city tour is set up in one step. Each copy
 * is a normal draft that is edited and published on its own. All copies are made together or not at all.
 */
router.post("/repeat", exhibitionMutationRateLimit, async (req, res) => {
  if (!(await isExhibitionCreationAllowed())) return res.status(403).json({ error: "New exhibition creation is temporarily disabled." });
  const parsed = repeatSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request" });
  const { exhibitionId, occurrences } = parsed.data;

  const organizerIds = await organizerIdsWithPermission(req.user!, "exhibition:create");
  const source = organizerIds.length
    ? await prisma.exhibition.findFirst({
        where: { id: exhibitionId, organizerId: { in: organizerIds }, eventId: { not: null }, event: { archivedAt: null } },
        include: { ticketTypes: true, stalls: true, event: { select: { id: true, venueId: true } } },
      })
    : null;
  if (!source || !source.event) return res.status(404).json({ error: "Exhibition not found" });
  const sourceEventId = source.event.id;

  try {
    let trialConsumedBy: string | null = null;
    const result = await prisma.$transaction(async (tx) => {
      await lockOrganizerForEntitlement(tx, source.organizerId);
      let series = (await tx.eventSeriesEvent.findUnique({ where: { eventId: sourceEventId }, select: { series: { select: { id: true, name: true } } } }))?.series ?? null;
      let position = 0;
      if (series) {
        position = ((await tx.eventSeriesEvent.aggregate({ where: { seriesId: series.id }, _max: { position: true } }))._max.position ?? 0) + 1;
      } else {
        series = await tx.eventSeries.create({
          data: { organizerId: source.organizerId, name: parsed.data.name ?? source.name, createdByUserId: req.user!.id },
          select: { id: true, name: true },
        });
        await tx.eventSeriesEvent.create({ data: { seriesId: series.id, eventId: sourceEventId, position: 0 } });
        position = 1;
      }

      const created: Array<{ id: string; eventId: string; name: string; startDate: Date | null; city: string | null }> = [];
      for (const occurrence of occurrences) {
        const { wasTrialFirstExhibition } = await assertCanCreateExhibition(tx, source.organizerId);
        if (source.stalls.length > 0) await assertCanCreateStall(tx, source.organizerId, source.stalls.length);
        const start = new Date(occurrence.startDate);
        const city = occurrence.city?.trim() ? occurrence.city.trim() : source.city;
        const copy = await copyExhibitionInTx(tx, source, {
          ownerId: req.user!.id,
          name: copyName(source.name, source.city, city),
          startDate: start,
          endDate: copyEndDate(source, start),
          city,
        });
        if (wasTrialFirstExhibition) trialConsumedBy = copy.id;
        if (copy.event) await tx.eventSeriesEvent.create({ data: { seriesId: series.id, eventId: copy.event.id, position } });
        position += 1;
        created.push({ id: copy.id, eventId: copy.event?.id ?? "", name: copy.name, startDate: copy.startDate, city: copy.city });
      }
      return { series, created };
    });
    if (trialConsumedBy) await logTrialConsumed(source.organizerId, req.user!.id, trialConsumedBy);
    await logAudit({
      actorUserId: req.user!.id,
      action: "eventSeries.repeated",
      entityType: "EventSeries",
      entityId: result.series.id,
      metadata: { sourceExhibitionId: source.id, copies: result.created.length },
    });
    return res.status(201).json({ series: result.series, exhibitions: result.created });
  } catch (err) {
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(source.organizerId, req.user!.id, err);
      return sendEntitlementError(res, err);
    }
    throw err;
  }
});

/** The series an event belongs to, with every date in it (any status), for the organizer's own management screen. */
router.get("/for-event/:eventId", async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "event:view");
  const link = organizerIds.length
    ? await prisma.eventSeriesEvent.findFirst({
        where: { eventId: req.params.eventId, series: { organizerId: { in: organizerIds } } },
        select: {
          series: {
            select: {
              id: true,
              name: true,
              events: {
                orderBy: { position: "asc" },
                select: { event: { select: { id: true, title: true, status: true, startDate: true, endDate: true, city: true, archivedAt: true } } },
              },
            },
          },
        },
      })
    : null;
  if (!link) return res.json({ series: null });
  const events = link.series.events
    .map((row) => row.event)
    .filter((event) => !event.archivedAt)
    .sort((a, b) => (a.startDate?.getTime() ?? Infinity) - (b.startDate?.getTime() ?? Infinity));
  return res.json({ series: { id: link.series.id, name: link.series.name, events } });
});

async function ownedSeries(user: Express.Request["user"], seriesId: string, permission: "event:update") {
  const organizerIds = await organizerIdsWithPermission(user!, permission);
  if (!organizerIds.length) return null;
  return prisma.eventSeries.findFirst({ where: { id: seriesId, organizerId: { in: organizerIds } }, select: { id: true, name: true } });
}

const renameSchema = z.object({ name: z.string().trim().min(2, "Give the series a name").max(120) });

router.patch("/:seriesId", exhibitionMutationRateLimit, async (req, res) => {
  const parsed = renameSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request" });
  const series = await ownedSeries(req.user, req.params.seriesId, "event:update");
  if (!series) return res.status(404).json({ error: "Series not found" });
  const updated = await prisma.eventSeries.update({ where: { id: series.id }, data: { name: parsed.data.name }, select: { id: true, name: true } });
  await logAudit({ actorUserId: req.user!.id, action: "eventSeries.renamed", entityType: "EventSeries", entityId: series.id, metadata: { from: series.name, to: updated.name } });
  return res.json({ series: updated });
});

/**
 * Take one date out of the series. The event itself is untouched: it just stops being listed with the
 * others. A series left with a single date is dissolved, since a run of one is not a run.
 */
router.delete("/:seriesId/events/:eventId", exhibitionMutationRateLimit, async (req, res) => {
  const series = await ownedSeries(req.user, req.params.seriesId, "event:update");
  if (!series) return res.status(404).json({ error: "Series not found" });
  const removed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.eventSeriesEvent.deleteMany({ where: { seriesId: series.id, eventId: req.params.eventId } });
    if (count === 0) return null;
    const left = await tx.eventSeriesEvent.count({ where: { seriesId: series.id } });
    if (left <= 1) await tx.eventSeries.delete({ where: { id: series.id } });
    return { dissolved: left <= 1 };
  });
  if (!removed) return res.status(404).json({ error: "That event is not in this series" });
  await logAudit({ actorUserId: req.user!.id, action: "eventSeries.dateRemoved", entityType: "EventSeries", entityId: series.id, metadata: { eventId: req.params.eventId, dissolved: removed.dissolved } });
  return res.json({ ok: true, dissolved: removed.dissolved });
});

export default router;
