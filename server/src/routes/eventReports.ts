import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { requireAuth } from "../middleware/auth";
import { profileMutationRateLimit } from "../middleware/rateLimit";

/**
 * A signed-in visitor reports a published event (scam, misleading, offensive...).
 * The report lands in the Super Admin support queue as a ticket of kind "event_report"; the admin
 * can then hold the event (see lib/eventModeration). Reporting never changes the event itself.
 */
const router = Router();
router.use(requireAuth);

export const EVENT_REPORT_REASONS = {
  scam: "Looks like a scam or fake event",
  misleading: "Misleading details or pictures",
  offensive: "Offensive or illegal content",
  wrong_info: "Wrong date, place or price",
  other: "Something else",
} as const;

const safeText = (value: string) =>
  ![...value].some((char) => {
    const code = char.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
  });

const schema = z.object({
  eventId: z.string().uuid(),
  reason: z.enum(Object.keys(EVENT_REPORT_REASONS) as [keyof typeof EVENT_REPORT_REASONS, ...Array<keyof typeof EVENT_REPORT_REASONS>]),
  details: z.string().trim().max(2000).refine(safeText, "Details contain unsupported characters").optional(),
}).strict();

router.post("/", profileMutationRateLimit, async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, reason, details } = parsed.data;

  // Only events the public can see can be reported; anything else looks like "not found".
  const event = await prisma.event.findFirst({ where: { id: eventId, status: "PUBLISHED" }, select: { id: true, title: true, organizerId: true } });
  if (!event) return res.status(404).json({ error: "Event not found" });

  // One open report per person and event, so a repeated tap cannot flood the queue.
  const source = `event-report:${event.id}:${req.user!.id}`;
  const existing = await prisma.supportTicket.findFirst({
    where: { kind: "event_report", source, status: { in: ["open", "in_progress", "waiting_customer"] } },
    select: { id: true },
  });
  if (existing) return res.status(200).json({ reported: true, duplicate: true });

  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { fullName: true, email: true } });
  const ticket = await prisma.supportTicket.create({
    data: {
      kind: "event_report",
      subject: `Event report: ${event.title}`.slice(0, 180),
      category: "exhibition",
      priority: reason === "scam" || reason === "offensive" ? "high" : "medium",
      requesterName: user?.fullName ?? null,
      requesterEmail: user?.email ?? null,
      requesterUserId: req.user!.id,
      source,
      messages: {
        create: {
          authorUserId: req.user!.id,
          body: [`Reason: ${EVENT_REPORT_REASONS[reason]}`, `Event: ${event.title} (${event.id})`, details ? `Details: ${details}` : null].filter(Boolean).join("\n"),
        },
      },
    },
    select: { id: true },
  });
  await logAudit({ actorUserId: req.user!.id, action: "eventReport.created", entityType: "Event", entityId: event.id, metadata: { reason, ticketId: ticket.id } });
  res.status(201).json({ reported: true, duplicate: false });
});

export default router;
