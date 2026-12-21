import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";

/**
 * One search box for support: paste an email, phone, ticket code, order id, payment id or gateway reference
 * and find the person, ticket, order and payment behind it. Read only.
 */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const querySchema = z.object({ q: z.string().trim().min(3, "Type at least 3 characters").max(200) });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get("/", async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const q = parsed.data.q;
  const isUuid = UUID.test(q);

  const [users, tickets, orders, payments] = await Promise.all([
    prisma.user.findMany({
      where: { OR: [{ email: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, { fullName: { contains: q, mode: "insensitive" } }, ...(isUuid ? [{ id: q }] : [])] },
      take: 10,
      orderBy: { createdAt: "desc" },
      select: { id: true, email: true, fullName: true, phone: true, userType: true, platformRole: true, suspended: true },
    }),
    prisma.eventTicket.findMany({
      where: { OR: [{ ticketCode: { equals: q, mode: "insensitive" } }, { attendeeEmail: { contains: q, mode: "insensitive" } }, { attendeePhone: { contains: q } }, ...(isUuid ? [{ id: q }] : [])] },
      take: 10,
      orderBy: { createdAt: "desc" },
      select: {
        id: true, ticketCode: true, status: true, attendeeName: true, attendeeEmail: true, checkedInAt: true,
        event: { select: { id: true, title: true } },
        eventTicketOrder: { select: { id: true, paymentId: true } },
      },
    }),
    isUuid
      ? prisma.eventTicketOrder.findMany({
          where: { OR: [{ id: q }, { paymentId: q }] },
          take: 5,
          select: { id: true, status: true, totalAmount: true, paymentId: true, event: { select: { id: true, title: true } }, user: { select: { id: true, email: true } } },
        })
      : Promise.resolve([]),
    prisma.payment.findMany({
      where: { OR: [{ providerPaymentId: q }, { providerOrderId: q }, ...(isUuid ? [{ id: q }] : [])] },
      take: 5,
      select: { id: true, status: true, amount: true, currency: true, provider: true, providerPaymentId: true, createdAt: true },
    }),
  ]);

  res.json({
    users,
    tickets: tickets.map((t) => ({
      id: t.id, ticketCode: t.ticketCode, status: t.status, attendeeName: t.attendeeName, attendeeEmail: t.attendeeEmail,
      checkedIn: t.checkedInAt !== null, eventId: t.event.id, eventTitle: t.event.title, orderId: t.eventTicketOrder.id, paymentId: t.eventTicketOrder.paymentId,
    })),
    orders: orders.map((o) => ({ id: o.id, status: o.status, amount: Number(o.totalAmount), paymentId: o.paymentId, eventId: o.event.id, eventTitle: o.event.title, buyerId: o.user.id, buyerEmail: o.user.email })),
    payments: payments.map((p) => ({ id: p.id, status: p.status, amount: Number(p.amount), currency: p.currency, provider: p.provider, providerPaymentId: p.providerPaymentId, createdAt: p.createdAt })),
  });
});

export default router;
