import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { reconcilePayments } from "../lib/paymentReconciliation";
import { listFlaggedStuckPayments } from "../lib/stuckPayments";
import { requestRefund, RefundError } from "../lib/refundService";
import {
  RefundRequestError,
  claimApproval,
  claimDecline,
  decideRefundRequestSchema,
  recordDecision,
  releaseApproval,
} from "../lib/refundRequests";

/**
 * Super admin "Money problems": everything that needs a person to look at money, in one place.
 * Open and lost card disputes, payments charged but not confirmed, ledger mismatches, and refund requests
 * waiting for an organizer. An admin can also refund a payment or decide a request when the organizer
 * cannot (suspended, away, or refusing wrongly). Every action needs a reason and is audited.
 */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const REQUEST_ESCALATION_DAYS = 3;

router.get("/issues", async (_req, res) => {
  const [disputeRows, stuck, report, requestRows] = await Promise.all([
    prisma.paymentDispute.findMany({
      where: { OR: [{ status: { in: ["OPEN", "UNDER_REVIEW"] } }, { status: "LOST", createdAt: { gte: new Date(Date.now() - 90 * 86400_000) } }] },
      orderBy: [{ respondBy: "asc" }, { createdAt: "desc" }],
      take: 100,
      include: {
        payment: {
          select: {
            id: true, amount: true, currency: true,
            eventTicketOrder: { select: { event: { select: { title: true, organizer: { select: { id: true, name: true } } } } } },
            stallBooking: { select: { exhibition: { select: { name: true, organizer: { select: { id: true, name: true } } } } } },
          },
        },
      },
    }),
    listFlaggedStuckPayments(),
    reconcilePayments({ from: new Date(Date.now() - 30 * 86400_000), limit: 5000 }),
    prisma.refundRequest.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: {
        requester: { select: { fullName: true, email: true } },
        payment: {
          select: {
            id: true, amount: true, currency: true,
            eventTicketOrder: { select: { event: { select: { title: true } } } },
            stallBooking: { select: { exhibition: { select: { name: true } }, stall: { select: { code: true } } } },
          },
        },
      },
    }),
  ]);

  const organizerIds = Array.from(new Set(requestRows.map((r) => r.organizerId)));
  const organizers = await prisma.organizer.findMany({ where: { id: { in: organizerIds } }, select: { id: true, name: true, suspended: true } });
  const organizerById = new Map(organizers.map((o) => [o.id, o]));
  const now = Date.now();

  res.json({
    disputes: disputeRows.map((row) => {
      const event = row.payment.eventTicketOrder?.event;
      const exhibition = row.payment.stallBooking?.exhibition;
      return {
        id: row.id,
        paymentId: row.paymentId,
        status: row.status,
        phase: row.phase,
        reasonCode: row.reasonCode,
        respondBy: row.respondBy,
        createdAt: row.createdAt,
        amount: Number(row.amount ?? row.payment.amount),
        currency: row.currency ?? row.payment.currency,
        title: event?.title ?? exhibition?.name ?? "",
        organizerId: (event?.organizer ?? exhibition?.organizer)?.id ?? null,
        organizerName: (event?.organizer ?? exhibition?.organizer)?.name ?? null,
        overdue: row.status !== "LOST" && !!row.respondBy && row.respondBy.getTime() < now,
      };
    }),
    stuckPayments: stuck,
    reconciliation: { ...report.summary, scannedPayments: report.scannedPayments, window: report.window, findings: report.findings.slice(0, 200), truncated: report.findings.length > 200 },
    refundRequests: requestRows.map((row) => {
      const organizer = organizerById.get(row.organizerId);
      const ageDays = Math.floor((now - row.createdAt.getTime()) / 86400_000);
      return {
        id: row.id,
        kind: row.kind,
        reason: row.reason,
        createdAt: row.createdAt,
        ageDays,
        waitingTooLong: ageDays >= REQUEST_ESCALATION_DAYS || !!organizer?.suspended,
        requesterName: row.requester.fullName,
        requesterEmail: row.requester.email,
        paymentId: row.paymentId,
        amount: Number(row.payment.amount),
        currency: row.payment.currency,
        title: row.payment.eventTicketOrder?.event.title ?? row.payment.stallBooking?.exhibition.name ?? "",
        organizerId: row.organizerId,
        organizerName: organizer?.name ?? null,
        organizerSuspended: organizer?.suspended ?? false,
      };
    }),
  });
});

const adminDecisionSchema = decideRefundRequestSchema.and(z.object({ note: z.string().trim().min(5, "Say why, so the customer and organizer can see it").max(500) }));

function refundErrorStatus(code: string) {
  return code === "EXCEEDS_REMAINING" || code === "INVALID_AMOUNT" || code === "FREE_PAYMENT" || code === "PAYMENT_NOT_REFUNDABLE" ? 400 : 404;
}

/** An admin decides a customer's refund request on the organizer's behalf. Same pipeline as the organizer's decision. */
router.post("/refund-requests/:id/decision", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = adminDecisionSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const request = await prisma.refundRequest.findUnique({ where: { id: req.params.id } });
  if (!request) return res.status(404).json({ error: "Refund request not found" });
  if (request.status !== "PENDING") return res.status(409).json({ error: `This request was already ${request.status.toLowerCase()}` });
  try {
    if (parsed.data.decision === "DECLINE") {
      if (!(await claimDecline(request.id))) return res.status(409).json({ error: "This request was already decided" });
      await recordDecision(request, { decidedByUserId: req.user!.id, approved: false, note: parsed.data.note });
      await logAudit({ actorUserId: req.user!.id, action: "platform.refund_request_declined", entityType: "RefundRequest", entityId: request.id, metadata: { organizerId: request.organizerId, note: parsed.data.note } });
      return res.json({ status: "DECLINED" });
    }
    if (!(await claimApproval(request.id, req.user!.id))) return res.status(409).json({ error: "This request was already decided" });
    try {
      const { refund } = await requestRefund({
        paymentId: request.paymentId,
        reason: "CUSTOMER_REQUEST",
        reasonNote: request.reason.slice(0, 1000),
        idempotencyKey: `refund-request-${request.id}`,
        requestedByUserId: req.user!.id,
        eventTicketId: request.eventTicketId ?? undefined,
      });
      await recordDecision(request, { decidedByUserId: req.user!.id, approved: true, note: parsed.data.note, refundId: refund.id });
      await logAudit({ actorUserId: req.user!.id, action: "platform.refund_request_approved", entityType: "RefundRequest", entityId: request.id, metadata: { organizerId: request.organizerId, refundId: refund.id, note: parsed.data.note } });
      return res.json({ status: "APPROVED", refundId: refund.id });
    } catch (error) {
      await releaseApproval(request.id);
      throw error;
    }
  } catch (err) {
    if (err instanceof RefundRequestError) return res.status(err.status).json({ error: err.message });
    if (err instanceof RefundError) return res.status(refundErrorStatus(err.code)).json({ error: err.message, code: err.code });
    throw err;
  }
});

/** The tickets of a ticket-order payment, so an admin can refund a single one. Empty for stall payments. */
router.get("/payments/:paymentId/tickets", async (req, res) => {
  const order = await prisma.eventTicketOrder.findUnique({
    where: { paymentId: req.params.paymentId },
    select: { tickets: { orderBy: { issuedAt: "asc" }, select: { id: true, attendeeName: true, status: true, seatLabel: true, eventTicketType: { select: { name: true } } } } },
  });
  res.json({
    tickets: (order?.tickets ?? []).map((t) => ({ id: t.id, attendeeName: t.attendeeName, status: t.status, seatLabel: t.seatLabel, typeName: t.eventTicketType.name })),
  });
});

const refundSchema = z.object({
  amount: z.number().positive().optional(),
  reasonNote: z.string().trim().min(5, "Say why this refund is being made").max(500),
  idempotencyKey: z.string().min(1).max(200),
  /** Refund just this ticket of an event ticket order. */
  eventTicketId: z.string().uuid().optional(),
}).strict();

/** Admin refund of a ticket order or stall booking payment, for when the organizer cannot or will not. */
router.post("/payments/:paymentId/refund", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = refundSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const { refund, payment } = await requestRefund({
      paymentId: req.params.paymentId,
      amount: parsed.data.amount,
      reason: "ADMINISTRATIVE",
      reasonNote: parsed.data.reasonNote,
      idempotencyKey: `admin-${parsed.data.idempotencyKey}`,
      requestedByUserId: req.user!.id,
      eventTicketId: parsed.data.eventTicketId,
    });
    await logAudit({ actorUserId: req.user!.id, action: "platform.payment_refunded", entityType: "Payment", entityId: payment.id, metadata: { refundId: refund.id, amount: parsed.data.amount ?? "full", ticketId: parsed.data.eventTicketId ?? null, note: parsed.data.reasonNote } });
    res.status(201).json({ refund, payment });
  } catch (err) {
    if (err instanceof RefundError) return res.status(refundErrorStatus(err.code)).json({ error: err.message, code: err.code });
    throw err;
  }
});

export default router;
