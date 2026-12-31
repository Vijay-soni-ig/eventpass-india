import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { withLockedEventAccess } from "../lib/lockedEventAccess";
import { logAudit } from "../lib/audit";
import { escapeCsvCell, formatIstDateTime } from "../lib/csv";
import { eventMutationRateLimit } from "../middleware/rateLimit";
import { FEATURED_MAX, FEEDBACK_REMINDER_RUN_KIND, FEEDBACK_RUN_KIND, PUBLIC_RATING_MIN, REPLY_MAX, feedbackDueAt, feedbackReminderDueAt, summarizeRatings, feedbackTrend, notifyFeedbackReply } from "../lib/eventFeedback";
import { prisma } from "../lib/prisma";

/**
 * What attendees said after an event: the average rating, how the stars spread, and each comment. Feedback is not a
 * module of its own: every event with attendees can have it, and organizers switch the request off per event.
 */
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const eventIdQuery = z.string().uuid();
/** Newest first; more than this is in the CSV. */
const LIST_LIMIT = 200;
const EXPORT_LIMIT = 20000;

router.get("/", async (req, res) => {
  const eventId = eventIdQuery.safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const access = await withLockedEventAccess(eventId.data, req.user!, "event:view", async (tx, event) => {
    const [details, ratings, responses, run, reminderRun] = await Promise.all([
      tx.event.findUniqueOrThrow({ where: { id: event.id }, select: { feedbackEnabled: true, ratingPublic: true, startDate: true, endDate: true, timezone: true } }),
      tx.eventFeedback.findMany({ where: { eventId: event.id }, select: { rating: true } }),
      tx.eventFeedback.findMany({
        where: { eventId: event.id },
        orderBy: { updatedAt: "desc" },
        take: LIST_LIMIT,
        select: {
          id: true, rating: true, comment: true, featuredAt: true, reply: true, removedAt: true, createdAt: true, updatedAt: true,
          user: { select: { fullName: true } },
          _count: { select: { reports: { where: { resolvedAt: null } } } },
        },
      }),
      tx.eventReminderRun.findUnique({ where: { eventId_kind: { eventId: event.id, kind: FEEDBACK_RUN_KIND } }, select: { createdAt: true, recipients: true } }),
      tx.eventReminderRun.findUnique({ where: { eventId_kind: { eventId: event.id, kind: FEEDBACK_REMINDER_RUN_KIND } }, select: { createdAt: true, recipients: true } }),
    ]);
    return { details, ratings, responses, run, reminderRun };
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  const { details, ratings, responses, run, reminderRun } = access;
  const trend = await feedbackTrend(eventId.data, details.timezone);
  const timing = details.startDate ? { startDate: details.startDate, endDate: details.endDate, timezone: details.timezone } : null;
  return res.json({
    enabled: details.feedbackEnabled,
    /** Whether the average rating shows on the public event page and cards (once PUBLIC_RATING_MIN people answered). */
    ratingPublic: details.ratingPublic,
    publicRatingMin: PUBLIC_RATING_MIN,
    /** When the request goes out (or went out): 10:00 the day after the event ends. */
    requestAt: timing ? feedbackDueAt(timing) : null,
    requestSent: run ? { at: run.createdAt, recipients: run.recipients } : null,
    /** The one follow-up to people who have not answered: three days after the request. */
    reminderAt: timing ? feedbackReminderDueAt(timing) : null,
    reminderSent: reminderRun ? { at: reminderRun.createdAt, recipients: reminderRun.recipients } : null,
    summary: summarizeRatings(ratings.map((row) => row.rating)),
    responses: responses.map((row) => ({
      id: row.id,
      rating: row.rating,
      comment: row.comment,
      featured: row.featuredAt !== null && row.removedAt === null,
      reply: row.reply,
      /** Taken down by the platform team after a report: off the event page for good. */
      removed: row.removedAt !== null,
      /** Reports waiting for the platform team. Who reported is never shown to the organizer. */
      openReports: row._count.reports,
      name: row.user.fullName,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })),
    featuredMax: FEATURED_MAX,
    replyMax: REPLY_MAX,
    /** How the rating changed: by day, by ticket type and across the dates of a repeating event. */
    trend,
  });
});

router.get("/export.csv", async (req, res) => {
  const eventId = eventIdQuery.safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const rows = await withLockedEventAccess(eventId.data, req.user!, "event:view", (tx, event) =>
    tx.eventFeedback.findMany({
      where: { eventId: event.id },
      orderBy: { createdAt: "asc" },
      take: EXPORT_LIMIT,
      select: { rating: true, comment: true, createdAt: true, updatedAt: true, user: { select: { fullName: true, email: true } } },
    }),
  );
  if (!rows) return res.status(404).json({ error: "Event not found" });
  const lines = [["Name", "Email", "Rating", "Comment", "Answered on", "Last changed"].map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push([row.user.fullName ?? "", row.user.email, row.rating, row.comment ?? "", formatIstDateTime(row.createdAt).slice(0, 10), formatIstDateTime(row.updatedAt).slice(0, 10)].map(escapeCsvCell).join(","));
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventFeedback.exported", entityType: "Event", entityId: eventId.data, metadata: { rows: rows.length } });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="event-feedback.csv"');
  return res.send("\uFEFF" + lines.join("\r\n") + "\r\n");
});

const settingsSchema = z.object({
  eventId: z.string().uuid(),
  /** Ask attendees the morning after. */
  enabled: z.boolean().optional(),
  /** Show the average rating on the public event page and cards. */
  ratingPublic: z.boolean().optional(),
}).strict().refine((body) => body.enabled !== undefined || body.ratingPublic !== undefined, { message: "Nothing to change" });

router.put("/settings", eventMutationRateLimit, async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, enabled, ratingPublic } = parsed.data;
  const updated = await withLockedEventAccess(eventId, req.user!, "event:update", (tx, event) =>
    tx.event.update({
      where: { id: event.id },
      data: { ...(enabled !== undefined ? { feedbackEnabled: enabled } : {}), ...(ratingPublic !== undefined ? { ratingPublic } : {}) },
      select: { feedbackEnabled: true, ratingPublic: true },
    }),
  );
  if (!updated) return res.status(404).json({ error: "Event not found" });
  await logAudit({ actorUserId: req.user!.id, action: "eventFeedback.settings_updated", entityType: "Event", entityId: eventId, metadata: { enabled: updated.feedbackEnabled, ratingPublic: updated.ratingPublic } });
  return res.json({ enabled: updated.feedbackEnabled, ratingPublic: updated.ratingPublic });
});

const featureSchema = z.object({ featured: z.boolean() }).strict();
const feedbackIdSchema = z.string().uuid();

/** Picks a comment for "What people said" on the event page, or takes it off. */
router.put("/responses/:feedbackId/featured", eventMutationRateLimit, async (req, res) => {
  const feedbackId = feedbackIdSchema.safeParse(req.params.feedbackId);
  const parsed = featureSchema.safeParse(req.body);
  if (!feedbackId.success) return res.status(404).json({ error: "Answer not found" });
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const row = await prisma.eventFeedback.findUnique({ where: { id: feedbackId.data }, select: { eventId: true } });
  if (!row) return res.status(404).json({ error: "Answer not found" });
  const result = await withLockedEventAccess(row.eventId, req.user!, "event:update", async (tx, event) => {
    const answer = await tx.eventFeedback.findFirst({ where: { id: feedbackId.data, eventId: event.id }, select: { comment: true, featuredAt: true, removedAt: true } });
    if (!answer) return { status: 404 as const, error: "Answer not found" };
    if (!parsed.data.featured) {
      await tx.eventFeedback.update({ where: { id: feedbackId.data }, data: { featuredAt: null } });
      return { status: 200 as const };
    }
    if (!answer.comment?.trim()) return { status: 400 as const, error: "Only answers with a comment can be shown." };
    if (answer.removedAt) return { status: 409 as const, error: "Our team took this comment down after a report, so it can't be shown." };
    if (answer.featuredAt) return { status: 200 as const };
    const shown = await tx.eventFeedback.count({ where: { eventId: event.id, featuredAt: { not: null }, removedAt: null } });
    if (shown >= FEATURED_MAX) return { status: 409 as const, error: `You can show up to ${FEATURED_MAX} comments. Take one off first.` };
    await tx.eventFeedback.update({ where: { id: feedbackId.data }, data: { featuredAt: new Date() } });
    return { status: 200 as const };
  });
  if (!result) return res.status(404).json({ error: "Answer not found" });
  if (result.status !== 200) return res.status(result.status).json({ error: result.error });
  await logAudit({ actorUserId: req.user!.id, action: parsed.data.featured ? "eventFeedback.featured" : "eventFeedback.unfeatured", entityType: "EventFeedback", entityId: feedbackId.data, metadata: { eventId: row.eventId } });
  return res.json({ featured: parsed.data.featured });
});

const replySchema = z.object({
  /** Empty or null removes the reply. */
  reply: z.string().trim().max(REPLY_MAX, `Keep the reply under ${REPLY_MAX} characters`).nullable(),
}).strict();

/** The organizer's short public reply to a comment, shown under it on the event page while the comment is shown. */
router.put("/responses/:feedbackId/reply", eventMutationRateLimit, async (req, res) => {
  const feedbackId = feedbackIdSchema.safeParse(req.params.feedbackId);
  const parsed = replySchema.safeParse(req.body);
  if (!feedbackId.success) return res.status(404).json({ error: "Answer not found" });
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const reply = parsed.data.reply ? parsed.data.reply : null;
  const row = await prisma.eventFeedback.findUnique({ where: { id: feedbackId.data }, select: { eventId: true } });
  if (!row) return res.status(404).json({ error: "Answer not found" });
  const result = await withLockedEventAccess(row.eventId, req.user!, "event:update", async (tx, event) => {
    const answer = await tx.eventFeedback.findFirst({ where: { id: feedbackId.data, eventId: event.id }, select: { comment: true, removedAt: true, reply: true } });
    if (!answer) return { status: 404 as const, error: "Answer not found" };
    if (reply && !answer.comment?.trim()) return { status: 400 as const, error: "Only comments can have a reply." };
    if (reply && answer.removedAt) return { status: 409 as const, error: "Our team took this comment down after a report, so it can't have a reply." };
    // Editing a reply keeps its first time, so the commenter is told once per reply, not on every edit.
    const isNew = Boolean(reply) && !answer.reply;
    if (reply !== answer.reply) {
      await tx.eventFeedback.update({ where: { id: feedbackId.data }, data: { reply, ...(isNew ? { repliedAt: new Date() } : reply ? {} : { repliedAt: null }) } });
    }
    return { status: 200 as const, isNew };
  });
  if (!result) return res.status(404).json({ error: "Answer not found" });
  if (result.status !== 200) return res.status(result.status).json({ error: result.error });
  await logAudit({ actorUserId: req.user!.id, action: reply ? "eventFeedback.replied" : "eventFeedback.reply_removed", entityType: "EventFeedback", entityId: feedbackId.data, metadata: { eventId: row.eventId } });
  if (result.isNew) {
    await notifyFeedbackReply(feedbackId.data).catch((error) => console.error("[event-feedback] reply notice failed", error));
  }
  return res.json({ reply });
});

export default router;
