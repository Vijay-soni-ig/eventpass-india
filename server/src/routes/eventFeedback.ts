import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { withLockedEventAccess } from "../lib/lockedEventAccess";
import { logAudit } from "../lib/audit";
import { escapeCsvCell } from "../lib/csv";
import { eventMutationRateLimit } from "../middleware/rateLimit";
import { FEEDBACK_RUN_KIND, PUBLIC_RATING_MIN, feedbackDueAt, summarizeRatings } from "../lib/eventFeedback";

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
    const [details, ratings, responses, run] = await Promise.all([
      tx.event.findUniqueOrThrow({ where: { id: event.id }, select: { feedbackEnabled: true, ratingPublic: true, startDate: true, endDate: true, timezone: true } }),
      tx.eventFeedback.findMany({ where: { eventId: event.id }, select: { rating: true } }),
      tx.eventFeedback.findMany({
        where: { eventId: event.id },
        orderBy: { updatedAt: "desc" },
        take: LIST_LIMIT,
        select: { id: true, rating: true, comment: true, createdAt: true, updatedAt: true, user: { select: { fullName: true } } },
      }),
      tx.eventReminderRun.findUnique({ where: { eventId_kind: { eventId: event.id, kind: FEEDBACK_RUN_KIND } }, select: { createdAt: true, recipients: true } }),
    ]);
    return { details, ratings, responses, run };
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  const { details, ratings, responses, run } = access;
  return res.json({
    enabled: details.feedbackEnabled,
    /** Whether the average rating shows on the public event page and cards (once PUBLIC_RATING_MIN people answered). */
    ratingPublic: details.ratingPublic,
    publicRatingMin: PUBLIC_RATING_MIN,
    /** When the request goes out (or went out): 10:00 the day after the event ends. */
    requestAt: details.startDate ? feedbackDueAt({ startDate: details.startDate, endDate: details.endDate, timezone: details.timezone }) : null,
    requestSent: run ? { at: run.createdAt, recipients: run.recipients } : null,
    summary: summarizeRatings(ratings.map((row) => row.rating)),
    responses: responses.map((row) => ({ id: row.id, rating: row.rating, comment: row.comment, name: row.user.fullName, createdAt: row.createdAt, updatedAt: row.updatedAt })),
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
    lines.push([row.user.fullName ?? "", row.user.email, row.rating, row.comment ?? "", row.createdAt.toISOString().slice(0, 10), row.updatedAt.toISOString().slice(0, 10)].map(escapeCsvCell).join(","));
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

export default router;
