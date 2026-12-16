import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { organizerIdsWithPermission } from "../lib/access";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { profileMutationRateLimit } from "../middleware/rateLimit";
import {
  EventMessageError,
  MESSAGE_BODY_MAX,
  MESSAGE_DAILY_LIMIT,
  MESSAGE_SUBJECT_MAX,
  eventMessageAudience,
  listEventMessages,
  sendEventMessage,
} from "../lib/eventMessages";

/** An organizer's notes to the people attached to their own event. Needs event:update on the event's organizer. */
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const sendSchema = z.object({
  eventId: z.string().uuid(),
  subject: z.string().trim().min(1, "Write a subject").max(MESSAGE_SUBJECT_MAX),
  message: z.string().trim().min(1, "Write a message").max(MESSAGE_BODY_MAX),
});

async function ownEvent(eventId: string, user: NonNullable<Express.Request["user"]>) {
  const organizerIds = await organizerIdsWithPermission(user, "event:update");
  if (organizerIds.length === 0) return null;
  return prisma.event.findFirst({ where: { id: eventId, organizerId: { in: organizerIds }, archivedAt: null }, select: { id: true } });
}

router.get("/", async (req, res) => {
  const eventId = z.string().uuid().safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "A valid eventId is required" });
  const event = await ownEvent(eventId.data, req.user!);
  if (!event) return res.status(404).json({ error: "Event not found" });
  const [messages, audience, sentToday] = await Promise.all([
    listEventMessages(event.id),
    eventMessageAudience(event.id),
    prisma.eventOrganizerMessage.count({ where: { eventId: event.id, createdAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) } } }),
  ]);
  return res.json({ messages, audienceSize: audience.length, remainingToday: Math.max(0, MESSAGE_DAILY_LIMIT - sentToday) });
});

router.post("/", profileMutationRateLimit, async (req, res) => {
  const parsed = sendSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid message" });
  const event = await ownEvent(parsed.data.eventId, req.user!);
  if (!event) return res.status(404).json({ error: "Event not found" });
  try {
    const result = await sendEventMessage({ eventId: event.id, senderUserId: req.user!.id, subject: parsed.data.subject, body: parsed.data.message });
    return res.status(201).json(result);
  } catch (error) {
    if (error instanceof EventMessageError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

export default router;
