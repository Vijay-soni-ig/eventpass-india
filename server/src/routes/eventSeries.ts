import { Router } from "express";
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

export default router;
