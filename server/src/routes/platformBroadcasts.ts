import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { enqueueNotificationIntent } from "../lib/notificationOutboxService";
import { broadcastRecipientUserIds } from "../lib/notificationEventRegistry";

/**
 * Super Admin announcements to every organizer or every exhibitor (in-app and email).
 * Plain text only (no links), and at most 3 per audience per day so a slip cannot flood inboxes.
 */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const AUDIENCES = ["organizers", "exhibitors"] as const;
const DAILY_LIMIT = 3;

router.get("/", async (_req, res) => {
  const broadcasts = await prisma.platformBroadcast.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
  res.json({ broadcasts, dailyLimit: DAILY_LIMIT });
});

router.get("/preview", async (req, res) => {
  const audience = z.enum(AUDIENCES).safeParse(req.query.audience);
  if (!audience.success) return res.status(400).json({ error: "Choose organizers or exhibitors" });
  const ids = await broadcastRecipientUserIds(audience.data);
  res.json({ audience: audience.data, recipients: ids.length });
});

const sendSchema = z.object({
  audience: z.enum(AUDIENCES),
  title: z.string().trim().min(3, "Add a title (at least 3 characters)").max(120),
  message: z.string().trim().min(10, "Write the message (at least 10 characters)").max(1000)
    .refine((m) => !/https?:\/\/|www\./i.test(m), "Links are not allowed in announcements"),
  /** The recipient count the admin saw on screen; refused if it changed so nobody sends to a different crowd. */
  confirmRecipients: z.number().int().min(0),
}).strict();

router.post("/", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = sendSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { audience, title, message, confirmRecipients } = parsed.data;

  const recent = await prisma.platformBroadcast.count({ where: { audience, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });
  if (recent >= DAILY_LIMIT) return res.status(429).json({ error: `You already sent ${DAILY_LIMIT} announcements to ${audience} in the last 24 hours. Try again tomorrow.` });

  const recipients = (await broadcastRecipientUserIds(audience)).length;
  if (recipients === 0) return res.status(409).json({ error: `There is nobody to send this to yet.` });
  if (recipients !== confirmRecipients) return res.status(409).json({ error: `The number of recipients changed to ${recipients}. Check it and send again.`, recipients });

  const broadcast = await prisma.platformBroadcast.create({
    data: { audience, title, message, sentByUserId: req.user!.id, recipientCount: recipients },
  });
  const key = `platform-broadcast:${broadcast.id}`;
  await enqueueNotificationIntent({
    eventKey: key,
    idempotencyKey: key,
    eventType: "PLATFORM_ANNOUNCEMENT",
    entityType: "PlatformBroadcast",
    entityId: broadcast.id,
    payload: { audience, title, message },
    actorUserId: req.user!.id,
  });
  await logAudit({ actorUserId: req.user!.id, action: "platform.broadcast_sent", entityType: "PlatformBroadcast", entityId: broadcast.id, metadata: { audience, recipients, title } });
  res.status(201).json({ broadcast });
});

export default router;
