import { Router } from "express";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { COMMENT_REPORT_REASONS, notifyFeedbackRemoved, type CommentReportReason } from "../lib/eventFeedback";

/**
 * Super admin queue of reported event comments ("What people said"), mounted under /api/platform/comment-reports.
 * Each entry is one comment with the reports still waiting on it. Keep closes the reports and leaves the comment;
 * Take down removes it from the event page for good (the organizer cannot pick it again) and closes the reports.
 */
const router = Router();
const QUEUE_LIMIT = 100;

router.get("/", async (_req, res) => {
  const rows = await prisma.eventFeedback.findMany({
    where: { reports: { some: { resolvedAt: null } } },
    take: QUEUE_LIMIT,
    select: {
      id: true,
      rating: true,
      comment: true,
      reply: true,
      featuredAt: true,
      removedAt: true,
      user: { select: { fullName: true } },
      event: { select: { id: true, title: true, organizer: { select: { id: true, name: true } } } },
      reports: { where: { resolvedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, reason: true, details: true, createdAt: true } },
    },
  });
  const comments = rows
    .map((row) => ({
      id: row.id,
      rating: row.rating,
      comment: row.comment,
      reply: row.reply,
      shown: row.featuredAt !== null && row.removedAt === null,
      author: row.user.fullName,
      event: { id: row.event.id, title: row.event.title },
      organizer: row.event.organizer,
      firstReportedAt: row.reports[0]?.createdAt ?? null,
      reports: row.reports.map((report) => ({
        id: report.id,
        reason: report.reason,
        reasonLabel: COMMENT_REPORT_REASONS[report.reason as CommentReportReason] ?? report.reason,
        details: report.details,
        createdAt: report.createdAt,
      })),
    }))
    .sort((a, b) => b.reports.length - a.reports.length || (a.firstReportedAt?.getTime() ?? 0) - (b.firstReportedAt?.getTime() ?? 0));
  res.json({ comments });
});

async function decide(feedbackId: string, adminUserId: string, outcome: "kept" | "removed") {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const row = await tx.eventFeedback.findUnique({ where: { id: feedbackId }, select: { id: true, eventId: true } });
    if (!row) return null;
    const closed = await tx.eventFeedbackReport.updateMany({ where: { feedbackId, resolvedAt: null }, data: { outcome, resolvedAt: now, resolvedById: adminUserId } });
    if (outcome === "removed") {
      await tx.eventFeedback.update({ where: { id: feedbackId }, data: { removedAt: now, featuredAt: null, reply: null, repliedAt: null } });
    }
    return { eventId: row.eventId, reports: closed.count };
  });
}

for (const [path, outcome] of [["keep", "kept"], ["remove", "removed"]] as const) {
  router.post(`/:feedbackId/${path}`, platformAdminMutationRateLimit, async (req, res) => {
    const result = await decide(req.params.feedbackId, req.user!.id, outcome);
    if (!result) return res.status(404).json({ error: "Comment not found" });
    await logAudit({ actorUserId: req.user!.id, action: outcome === "kept" ? "eventFeedback.report_kept" : "eventFeedback.removed", entityType: "EventFeedback", entityId: req.params.feedbackId, metadata: { eventId: result.eventId, reports: result.reports } });
    if (outcome === "removed") {
      // The organizer hears about it in the app and by email; a failed notice never undoes the take-down.
      await notifyFeedbackRemoved(req.params.feedbackId).catch((error) => console.error(JSON.stringify({ event: "event_feedback_removed_notice_failed", feedbackId: req.params.feedbackId, message: error instanceof Error ? error.message : "Unknown error" })));
    }
    return res.json({ outcome, reports: result.reports });
  });
}

export default router;
