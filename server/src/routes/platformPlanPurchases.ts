import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { requestRefund, finalizeRefundSuccess, finalizeRefundFailure, RefundError } from "../lib/refundService";
import { getPaymentProvider, MockPaymentProvider } from "../lib/payments";

/**
 * Super Admin view of plan purchases (organizers buying ExhibitTix plans on
 * the platform's own gateway account) and full refunds of them. Mounted
 * under /api/platform, so requireAuth + requirePlatformAdmin already ran.
 *
 * A refund goes through the shared refund pipeline (payment row lock,
 * idempotency key, provider call outside the lock). The plan is taken back
 * only when the gateway confirms the refund, in finalizeRefundSuccess().
 */
const router = Router();

const listQuerySchema = z.object({
  organizerId: z.string().min(1).max(100).optional(),
  status: z.enum(["pending", "paid", "failed", "cancelled", "refunded"]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const purchaseInclude = {
  plan: { select: { code: true, name: true } },
  organizer: { select: { id: true, name: true } },
  payment: {
    select: {
      id: true, status: true, provider: true, providerPaymentId: true, amount: true, refundedAmount: true,
      refunds: { select: { id: true, amount: true, status: true, reason: true, reasonNote: true, failureReason: true, createdAt: true, completedAt: true }, orderBy: { createdAt: "desc" as const } },
    },
  },
} satisfies Prisma.PlanPurchaseInclude;

type PurchaseRow = Prisma.PlanPurchaseGetPayload<{ include: typeof purchaseInclude }>;

function view(row: PurchaseRow) {
  const refunds = row.payment?.refunds ?? [];
  const refundInProgress = refunds.some((r) => r.status === "REQUESTED" || r.status === "PROCESSING");
  const cashPaid = Number(row.amount) > 0 && !!row.payment;
  return {
    id: row.id,
    organizer: row.organizer,
    planCode: row.plan.code,
    planName: row.plan.name,
    status: row.status,
    listPrice: Number(row.listPrice),
    discountAmount: Number(row.discountAmount),
    referralCreditAmount: Number(row.referralCreditAmount),
    amount: Number(row.amount),
    currency: row.currency,
    offerCode: row.offerCode,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    paidAt: row.paidAt,
    refundedAt: row.refundedAt,
    createdAt: row.createdAt,
    payment: row.payment
      ? { id: row.payment.id, status: row.payment.status, provider: row.payment.provider, amount: Number(row.payment.amount), refundedAmount: Number(row.payment.refundedAmount) }
      : null,
    refunds: refunds.map((r) => ({ ...r, amount: Number(r.amount) })),
    refundInProgress,
    canRefund: row.status === "paid" && cashPaid && !refundInProgress && row.payment?.status === "paid",
  };
}

router.get("/", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid plan purchase filter" });
  const { organizerId, status, page, pageSize } = parsed.data;
  const where: Prisma.PlanPurchaseWhereInput = { ...(organizerId ? { organizerId } : {}), ...(status ? { status } : {}) };
  const [rows, total] = await Promise.all([
    prisma.planPurchase.findMany({ where, include: purchaseInclude, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.planPurchase.count({ where }),
  ]);
  res.json({ purchases: rows.map(view), total, page, pageSize });
});

const refundSchema = z.object({
  reason: z.enum(["CUSTOMER_REQUEST", "DUPLICATE_PAYMENT", "ADMINISTRATIVE", "OTHER"]),
  reasonNote: z.string().trim().min(3, "Add a short note explaining the refund").max(1000),
  idempotencyKey: z.string().min(8).max(200),
});

router.post("/:id/refund", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = refundSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const row = await prisma.planPurchase.findUnique({ where: { id: req.params.id }, include: purchaseInclude });
  if (!row) return res.status(404).json({ error: "Plan purchase not found" });
  const current = view(row);
  // A replay of the same request returns the refund already created for it.
  const replay = row.payment ? await prisma.refund.findUnique({ where: { paymentId_idempotencyKey: { paymentId: row.payment.id, idempotencyKey: parsed.data.idempotencyKey } } }) : null;
  if (!replay) {
    if (row.status === "refunded") return res.status(409).json({ error: "This purchase has already been refunded", code: "ALREADY_REFUNDED" });
    if (row.status !== "paid") return res.status(409).json({ error: "Only a paid purchase can be refunded", code: "NOT_PAID" });
    if (!row.payment || Number(row.amount) <= 0) {
      return res.status(409).json({ error: "This purchase cost nothing (free offer or referral credits), so there is no money to refund. Change the plan instead.", code: "NOTHING_PAID" });
    }
    if (current.refundInProgress) return res.status(409).json({ error: "A refund for this purchase is already in progress", code: "REFUND_IN_PROGRESS" });
  }

  try {
    const { refund, payment } = await requestRefund({
      paymentId: row.payment!.id,
      reason: parsed.data.reason,
      reasonNote: parsed.data.reasonNote,
      idempotencyKey: parsed.data.idempotencyKey,
      requestedByUserId: req.user!.id,
    });
    const updated = await prisma.planPurchase.findUniqueOrThrow({ where: { id: row.id }, include: purchaseInclude });
    res.status(replay ? 200 : 201).json({ refund: { ...refund, amount: Number(refund.amount) }, paymentStatus: payment.status, purchase: view(updated) });
  } catch (err) {
    if (err instanceof RefundError) {
      const status = err.code === "REFUND_NOT_FOUND" ? 404 : 409;
      return res.status(status).json({ error: err.message, code: err.code });
    }
    throw err;
  }
});

const mockCompleteSchema = z.object({ outcome: z.enum(["success", "failure"]) });

/** Dev/test only: settles a pending mock-gateway refund, standing in for the gateway's refund webhook. */
router.post("/:id/refunds/:refundId/mock-complete", platformAdminMutationRateLimit, async (req, res) => {
  if (!(getPaymentProvider() instanceof MockPaymentProvider)) {
    return res.status(403).json({ error: "Mock refund completion is only available when PAYMENT_PROVIDER=mock" });
  }
  const parsed = mockCompleteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const row = await prisma.planPurchase.findUnique({ where: { id: req.params.id }, select: { paymentId: true } });
  if (!row?.paymentId) return res.status(404).json({ error: "Plan purchase not found" });
  const refund = await prisma.refund.findFirst({ where: { id: req.params.refundId, paymentId: row.paymentId } });
  if (!refund) return res.status(404).json({ error: "Refund not found" });
  const outcome = parsed.data.outcome === "success"
    ? await finalizeRefundSuccess(refund.id, refund.providerRefundId ?? `mock_refund_${refund.id}`)
    : await finalizeRefundFailure(refund.id, "Simulated refund failure for testing");
  const updated = await prisma.planPurchase.findUniqueOrThrow({ where: { id: req.params.id }, include: purchaseInclude });
  res.json({ refund: { ...outcome.refund, amount: Number(outcome.refund.amount) }, paymentStatus: outcome.payment.status, purchase: view(updated) });
});

export default router;
