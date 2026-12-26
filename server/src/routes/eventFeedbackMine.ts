import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { eventFeedbackSubmitRateLimit } from "../middleware/rateLimit";
import { attendedEvent, feedbackDueAt, feedbackOpenUntil } from "../lib/eventFeedback";

/**
 * "How was it?" on the event page: a signed-in visitor who went to the event rates it there, without the email link.
 * Same rules as the link (routes/publicEventFeedback.ts): open from the morning after the event for 30 days, only to
 * people with a ticket scanned at the door or a confirmed registration, and only while the organizer collects feedback.
 * It reads and writes the caller's own answer only.
 */
const router = Router();
router.use(requireAuth);

const eventIdSchema = z.string().uuid();
const NOT_FOUND = "Event not found";

type Loaded =
  | { kind: "missing" }
  | { kind: "hidden" }
  | { kind: "open"; eventId: string }
  | { kind: "closed"; eventId: string };

/** "hidden": nothing to show on the page (not over yet, feedback off, or the caller didn't go). */
async function load(eventId: string, userId: string, now = new Date()): Promise<Loaded> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, startDate: true, endDate: true, timezone: true, feedbackEnabled: true, archivedAt: true },
  });
  if (!event || !event.startDate || event.archivedAt) return { kind: "missing" };
  if (!event.feedbackEnabled) return { kind: "hidden" };
  const timing = { startDate: event.startDate, endDate: event.endDate, timezone: event.timezone };
  if (now < feedbackDueAt(timing)) return { kind: "hidden" };
  if (!(await attendedEvent(event.id, userId))) return { kind: "hidden" };
  return feedbackOpenUntil(timing) < now ? { kind: "closed", eventId: event.id } : { kind: "open", eventId: event.id };
}

const answerSelect = { rating: true, comment: true, updatedAt: true } as const;

router.get("/:eventId", async (req, res) => {
  const eventId = eventIdSchema.safeParse(req.params.eventId);
  if (!eventId.success) return res.status(404).json({ error: NOT_FOUND });
  const loaded = await load(eventId.data, req.user!.id);
  if (loaded.kind === "missing") return res.status(404).json({ error: NOT_FOUND });
  if (loaded.kind === "hidden") return res.json({ canRate: false, open: false, answer: null });
  const answer = await prisma.eventFeedback.findUnique({
    where: { eventId_userId: { eventId: loaded.eventId, userId: req.user!.id } },
    select: answerSelect,
  });
  return res.json({ canRate: true, open: loaded.kind === "open", answer });
});

const answerSchema = z.object({
  rating: z.number().int().min(1, "Choose from 1 to 5 stars").max(5, "Choose from 1 to 5 stars"),
  comment: z.string().trim().max(2000, "Keep the comment under 2,000 characters").optional().nullable(),
}).strict();

router.put("/:eventId", eventFeedbackSubmitRateLimit, async (req, res) => {
  const eventId = eventIdSchema.safeParse(req.params.eventId);
  if (!eventId.success) return res.status(404).json({ error: NOT_FOUND });
  const parsed = answerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const loaded = await load(eventId.data, req.user!.id);
  if (loaded.kind === "missing") return res.status(404).json({ error: NOT_FOUND });
  if (loaded.kind === "hidden") return res.status(403).json({ error: "Only people who went to this event can rate it, once it is over." });
  if (loaded.kind === "closed") return res.status(409).json({ error: "Feedback for this event is closed." });
  const comment = parsed.data.comment ? parsed.data.comment : null;
  const answer = await prisma.eventFeedback.upsert({
    where: { eventId_userId: { eventId: loaded.eventId, userId: req.user!.id } },
    create: { eventId: loaded.eventId, userId: req.user!.id, rating: parsed.data.rating, comment },
    update: { rating: parsed.data.rating, comment },
    select: answerSelect,
  });
  return res.json({ answer });
});

export default router;
