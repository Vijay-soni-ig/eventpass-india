import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { requireAuth } from "../middleware/auth";
import { profileMutationRateLimit } from "../middleware/rateLimit";
import { COMMENT_REPORT_REASONS, type CommentReportReason } from "../lib/eventFeedback";
import { PUBLIC_EVENT_STATUSES } from "../lib/eventLifecycle";

/**
 * A signed-in visitor reports a comment shown under "What people said" on a public event page. The report waits for
 * the platform team (routes/platformCommentReports.ts), who keep the comment or take it down. Reporting never changes
 * the comment by itself, and the organizer sees only how many reports are waiting, never who sent them.
 */
const router = Router();
router.use(requireAuth);

const reasons = Object.keys(COMMENT_REPORT_REASONS) as [CommentReportReason, ...CommentReportReason[]];

const safeText = (value: string) =>
  ![...value].some((char) => {
    const code = char.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
  });

const schema = z.object({
  feedbackId: z.string().uuid(),
  reason: z.enum(reasons),
  details: z.string().trim().max(1000, "Keep the details under 1,000 characters").refine(safeText, "Details contain unsupported characters").optional(),
}).strict();

router.post("/", profileMutationRateLimit, async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { feedbackId, reason, details } = parsed.data;

  // Only comments the public can see can be reported; anything else looks like "not found".
  const comment = await prisma.eventFeedback.findFirst({
    where: {
      id: feedbackId,
      featuredAt: { not: null },
      removedAt: null,
      event: { visibility: "public", archivedAt: null, status: { in: [...PUBLIC_EVENT_STATUSES] } },
    },
    select: { id: true, eventId: true },
  });
  if (!comment) return res.status(404).json({ error: "Comment not found" });

  // One report per person and comment, so a repeated tap cannot flood the queue. Reporting again updates the reason.
  const existing = await prisma.eventFeedbackReport.findUnique({ where: { feedbackId_reporterId: { feedbackId, reporterId: req.user!.id } }, select: { id: true, resolvedAt: true } });
  if (existing && existing.resolvedAt === null) {
    await prisma.eventFeedbackReport.update({ where: { id: existing.id }, data: { reason, details: details || null } });
    return res.status(200).json({ reported: true, duplicate: true });
  }
  if (existing) {
    // The team already looked at this person's report and kept the comment; a new report reopens it.
    await prisma.eventFeedbackReport.update({ where: { id: existing.id }, data: { reason, details: details || null, outcome: null, resolvedAt: null, resolvedById: null, createdAt: new Date() } });
  } else {
    await prisma.eventFeedbackReport.create({ data: { feedbackId, reporterId: req.user!.id, reason, details: details || null } });
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventFeedback.reported", entityType: "EventFeedback", entityId: feedbackId, metadata: { eventId: comment.eventId, reason } });
  return res.status(201).json({ reported: true, duplicate: false });
});

export default router;
