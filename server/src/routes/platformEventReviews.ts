import { Router } from "express";
import { z } from "zod";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { approveReview, EventReviewError, listPendingReviews, rejectReview } from "../lib/eventReview";

/** Super admin queue of events waiting for pre-live review, mounted under /api/platform/event-reviews. */
const router = Router();

router.get("/", async (_req, res) => {
  res.json({ events: await listPendingReviews() });
});

function sendError(res: import("express").Response, err: EventReviewError) {
  return res.status(err.code === "NOT_FOUND" ? 404 : 409).json({ error: err.message, code: err.code });
}

router.post("/:id/approve", platformAdminMutationRateLimit, async (req, res) => {
  try {
    res.json(await approveReview({ eventId: req.params.id, adminUserId: req.user!.id }));
  } catch (err) {
    if (err instanceof EventReviewError) return sendError(res, err);
    throw err;
  }
});

const rejectSchema = z.object({ reason: z.string().trim().min(5).max(500) }).strict();

router.post("/:id/reject", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = rejectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Tell the organizer what to fix (at least 5 characters)." });
  try {
    res.json(await rejectReview({ eventId: req.params.id, adminUserId: req.user!.id, reason: parsed.data.reason }));
  } catch (err) {
    if (err instanceof EventReviewError) return sendError(res, err);
    throw err;
  }
});

export default router;
