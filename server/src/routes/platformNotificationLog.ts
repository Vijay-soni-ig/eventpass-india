import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";

/** Read-only log of notifications the platform tried to send: what, to whom, and whether it was delivered. */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const query = z.object({
  status: z.string().trim().max(30).optional(),
  channel: z.enum(["IN_APP", "EMAIL", "PUSH", "WHATSAPP", "SMS"]).optional(),
  eventType: z.string().trim().max(80).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

router.get("/", async (req, res) => {
  const parsed = query.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { status, channel, eventType, search, page, limit } = parsed.data;
  const where = {
    ...(status ? { status } : {}),
    ...(channel ? { channel } : {}),
    ...(eventType ? { intent: { event_type: eventType } } : {}),
    ...(search ? { recipient: { email: { contains: search, mode: "insensitive" as const } } } : {}),
  };
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [rows, total, byStatus] = await Promise.all([
    prisma.notificationDelivery.findMany({
      where,
      orderBy: { created_at: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true, channel: true, status: true, attempts: true, last_error: true, created_at: true, sent_at: true, template_key: true,
        intent: { select: { event_type: true } },
        recipient: { select: { id: true, email: true } },
      },
    }),
    prisma.notificationDelivery.count({ where }),
    prisma.notificationDelivery.groupBy({ by: ["status"], where: { created_at: { gte: since } }, _count: { _all: true } }),
  ]);
  res.json({
    deliveries: rows.map((r) => ({
      id: r.id, channel: r.channel, status: r.status, attempts: r.attempts, lastError: r.last_error, createdAt: r.created_at, sentAt: r.sent_at,
      eventType: r.intent.event_type, recipient: r.recipient,
    })),
    total, page, pageSize: limit,
    last7Days: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
  });
});

export default router;
