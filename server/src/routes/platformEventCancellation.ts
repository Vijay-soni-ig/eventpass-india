import { Router } from "express";
import { z } from "zod";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import {
  EventCancellationError,
  cancelEvent,
  eventCancellationErrorStatus,
  getEventCancellationStatus,
  kickEventCancellation,
  previewEventCancellation,
  retryFailedCancellationRefunds,
} from "../lib/eventCancellation";
import { EventModerationError, eventModerationErrorStatus, holdEvent, releaseEvent } from "../lib/eventModeration";
import { prisma } from "../lib/prisma";
import { Prisma, EventStatus, EventType } from "@prisma/client";

/**
 * Super admin side of event cancellation, mounted under /api/platform/events
 * (requirePlatformAdmin is applied by routes/platform.ts). Same service and
 * rules as the organizer routes in routes/events.ts; a super admin simply has
 * no organizer membership to pass /api/events' requireOrganizerAccess.
 */
const router = Router();

function sendError(res: import("express").Response, err: EventCancellationError) {
  return res.status(eventCancellationErrorStatus(err)).json({ error: err.message, code: err.code, ...(err.cancellationId ? { cancellationId: err.cancellationId } : {}) });
}

const cancelSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict();

const listQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  type: z.nativeEnum(EventType).optional(),
  status: z.nativeEnum(EventStatus).optional(),
  held: z.enum(["true"]).optional(),
  organizerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Every event on the platform, of any type. The exhibitions screen only knows events that have an exhibition. */
router.get("/", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, type, status, held, organizerId, page, pageSize } = parsed.data;
  const where: Prisma.EventWhereInput = {
    archivedAt: null,
    ...(type ? { eventType: type } : {}),
    ...(status ? { status } : {}),
    ...(held ? { moderationHeldAt: { not: null } } : {}),
    ...(organizerId ? { organizerId } : {}),
    ...(search ? { OR: [{ title: { contains: search, mode: "insensitive" } }, { city: { contains: search, mode: "insensitive" } }, { organizer: { name: { contains: search, mode: "insensitive" } } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.event.count({ where }),
    prisma.event.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, title: true, eventType: true, status: true, city: true, venue: true, startDate: true, endDate: true, createdAt: true,
        moderationHeldAt: true, moderationReason: true,
        organizer: { select: { id: true, name: true, suspended: true } },
        exhibition: { select: { id: true } },
      },
    }),
  ]);
  res.json({
    total, page, pageSize,
    events: rows.map((e) => ({
      id: e.id, title: e.title, eventType: e.eventType, status: e.status, city: e.city, venue: e.venue,
      startDate: e.startDate, endDate: e.endDate, createdAt: e.createdAt,
      held: e.moderationHeldAt !== null, holdReason: e.moderationReason,
      organizerId: e.organizer?.id ?? null, organizerName: e.organizer?.name ?? null, organizerSuspended: e.organizer?.suspended ?? false,
      exhibitionId: e.exhibition?.id ?? null,
    })),
  });
});

router.get("/:id/cancellation/preview", async (req, res) => {
  try {
    res.json({ preview: await previewEventCancellation(req.params.id, req.user!) });
  } catch (err) {
    if (err instanceof EventCancellationError) return sendError(res, err);
    throw err;
  }
});

router.post("/:id/cancel", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = cancelSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const cancellation = await cancelEvent({ eventId: req.params.id, user: req.user!, reason: parsed.data.reason });
    kickEventCancellation(cancellation.id);
    res.status(202).json({ cancellation: { id: cancellation.id, status: cancellation.status } });
  } catch (err) {
    if (err instanceof EventCancellationError) return sendError(res, err);
    throw err;
  }
});

router.get("/:id/cancellation", async (req, res) => {
  try {
    res.json({ cancellation: await getEventCancellationStatus(req.params.id, req.user!) });
  } catch (err) {
    if (err instanceof EventCancellationError) return sendError(res, err);
    throw err;
  }
});

router.post("/:id/cancellation/retry", platformAdminMutationRateLimit, async (req, res) => {
  try {
    const result = await retryFailedCancellationRefunds(req.params.id, req.user!);
    if (result.requeued > 0) kickEventCancellation(result.cancellationId);
    res.status(202).json(result);
  } catch (err) {
    if (err instanceof EventCancellationError) return sendError(res, err);
    throw err;
  }
});

const holdSchema = z.object({ reason: z.string().trim().min(5, "Say why, so the organizer knows what to fix").max(500) }).strict();
const releaseSchema = z.object({ note: z.string().trim().max(500).optional() }).strict();

function sendModerationError(res: import("express").Response, err: EventModerationError) {
  return res.status(eventModerationErrorStatus(err)).json({ error: err.message, code: err.code });
}

/** Takes a live event off sale without cancelling it or refunding anyone. The organizer cannot undo it. */
router.post("/:id/hold", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = holdSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    res.json(await holdEvent({ eventId: req.params.id, adminUserId: req.user!.id, reason: parsed.data.reason }));
  } catch (err) {
    if (err instanceof EventModerationError) return sendModerationError(res, err);
    throw err;
  }
});

router.post("/:id/release", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = releaseSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    res.json(await releaseEvent({ eventId: req.params.id, adminUserId: req.user!.id, note: parsed.data.note }));
  } catch (err) {
    if (err instanceof EventModerationError) return sendModerationError(res, err);
    throw err;
  }
});

/** The admin exhibition screen knows the exhibition id; these resolve its linked event. */
async function linkedEventId(exhibitionId: string): Promise<string | null> {
  const row = await prisma.exhibition.findUnique({ where: { id: exhibitionId }, select: { eventId: true } });
  return row?.eventId ?? null;
}

export const exhibitionModerationRouter = Router();
exhibitionModerationRouter.post("/:id/hold", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = holdSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const eventId = await linkedEventId(req.params.id);
  if (!eventId) return res.status(409).json({ error: "This exhibition has no linked event yet, so it can't be put on hold." });
  try {
    res.json(await holdEvent({ eventId, adminUserId: req.user!.id, reason: parsed.data.reason }));
  } catch (err) {
    if (err instanceof EventModerationError) return sendModerationError(res, err);
    throw err;
  }
});
exhibitionModerationRouter.post("/:id/release", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = releaseSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const eventId = await linkedEventId(req.params.id);
  if (!eventId) return res.status(409).json({ error: "This exhibition has no linked event." });
  try {
    res.json(await releaseEvent({ eventId, adminUserId: req.user!.id, note: parsed.data.note }));
  } catch (err) {
    if (err instanceof EventModerationError) return sendModerationError(res, err);
    throw err;
  }
});

export default router;
