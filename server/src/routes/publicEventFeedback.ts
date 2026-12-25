import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { attendedEvent, feedbackOpenUntil, readFeedbackToken } from "../lib/eventFeedback";
import { eventFeedbackSubmitRateLimit, publicReadRateLimit } from "../middleware/rateLimit";

/**
 * The page behind the after-event email's "How was it?" link. Public on purpose: the signed token in the link names
 * the event and the person, so they can answer without signing in. It only ever reads or writes that one person's
 * answer for that one event, and only while the link is open (30 days after the request goes out).
 */
const router = Router();

const tokenSchema = z.string().min(20).max(600);
const INVALID = "This feedback link is not valid.";

async function loadForToken(token: string) {
  const info = readFeedbackToken(token);
  if (!info) return { kind: "invalid" } as const;
  const event = await prisma.event.findUnique({
    where: { id: info.eventId },
    select: { id: true, title: true, startDate: true, endDate: true, timezone: true, feedbackEnabled: true, archivedAt: true, organizer: { select: { name: true } } },
  });
  if (!event || !event.startDate || event.archivedAt) return { kind: "invalid" } as const;
  if (!event.feedbackEnabled) return { kind: "closed", event } as const;
  if (feedbackOpenUntil({ startDate: event.startDate, endDate: event.endDate, timezone: event.timezone }) < new Date()) return { kind: "closed", event } as const;
  // The token is only handed to people who went, but check again: a refunded ticket no longer counts.
  if (!(await attendedEvent(event.id, info.userId))) return { kind: "invalid" } as const;
  return { kind: "ok", event, userId: info.userId } as const;
}

function publicEvent(event: { id: string; title: string; startDate: Date | null; endDate: Date | null; organizer: { name: string } | null }) {
  return { id: event.id, title: event.title, startDate: event.startDate, endDate: event.endDate, organizerName: event.organizer?.name ?? null };
}

router.get("/event-feedback", publicReadRateLimit, async (req, res) => {
  const token = tokenSchema.safeParse(req.query.token);
  if (!token.success) return res.status(400).json({ error: INVALID });
  const loaded = await loadForToken(token.data);
  if (loaded.kind === "invalid") return res.status(404).json({ error: INVALID });
  if (loaded.kind === "closed") return res.json({ event: publicEvent(loaded.event), open: false, answer: null });
  const answer = await prisma.eventFeedback.findUnique({
    where: { eventId_userId: { eventId: loaded.event.id, userId: loaded.userId } },
    select: { rating: true, comment: true, updatedAt: true },
  });
  return res.json({ event: publicEvent(loaded.event), open: true, answer });
});

const answerSchema = z.object({
  token: tokenSchema,
  rating: z.number().int().min(1, "Choose from 1 to 5 stars").max(5, "Choose from 1 to 5 stars"),
  comment: z.string().trim().max(2000, "Keep the comment under 2,000 characters").optional().nullable(),
}).strict();

router.post("/event-feedback", eventFeedbackSubmitRateLimit, async (req, res) => {
  const parsed = answerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const loaded = await loadForToken(parsed.data.token);
  if (loaded.kind === "invalid") return res.status(404).json({ error: INVALID });
  if (loaded.kind === "closed") return res.status(409).json({ error: "Feedback for this event is closed." });
  const comment = parsed.data.comment ? parsed.data.comment : null;
  const answer = await prisma.eventFeedback.upsert({
    where: { eventId_userId: { eventId: loaded.event.id, userId: loaded.userId } },
    create: { eventId: loaded.event.id, userId: loaded.userId, rating: parsed.data.rating, comment },
    update: { rating: parsed.data.rating, comment },
    select: { rating: true, comment: true, updatedAt: true },
  });
  return res.json({ answer });
});

export default router;
