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

export default router;
