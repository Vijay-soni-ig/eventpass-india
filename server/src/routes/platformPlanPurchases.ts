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
  /** Only plan purchases, or only add-on packs. Omitted: both. */
  kind: z.enum(["plan", "add_on"]).optional(),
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

const addOnInclude = {
  organizer: purchaseInclude.organizer,
  event: { select: { title: true } },
  payment: purchaseInclude.payment,
} satisfies Prisma.AddOnPurchaseInclude;
type AddOnRow = Prisma.AddOnPurchaseGetPayload<{ include: typeof addOnInclude }>;

const ADD_ON_LABEL: Record<string, string> = { ATTENDEES: "attendees", STALLS: "stalls", SEAT: "team seat", ANNUAL_EVENT: "Growth Annual event" };

/** An add-on purchase in the same shape as a plan purchase, so one list and one refund flow serve both. */
function addOnView(row: AddOnRow) {
  const refunds = row.payment?.refunds ?? [];
  const refundInProgress = refunds.some((r) => r.status === "REQUESTED" || r.status === "PROCESSING");
  return {
    id: row.id,
    isAddOn: true,
    organizer: row.organizer,
    planCode: row.planCode,
    planName: `Add-on: +${row.quantityAdded.toLocaleString("en-IN")} ${ADD_ON_LABEL[row.kind] ?? "add-on"}${row.event ? ` for ${row.event.title}` : ""}`,
    status: row.status,
    listPrice: Number(row.amount),
    discountAmount: 0,
    referralCreditAmount: 0,
    amount: Number(row.amount),
    currency: row.currency,
    offerCode: null,
    periodStart: row.paidAt,
    periodEnd: row.validUntil,
    paidAt: row.paidAt,
    refundedAt: row.refundedAt,
    createdAt: row.createdAt,
    payment: row.payment
      ? { id: row.payment.id, status: row.payment.status, provider: row.payment.provider, amount: Number(row.payment.amount), refundedAmount: Number(row.payment.refundedAmount) }
      : null,
    refunds: refunds.map((r) => ({ ...r, amount: Number(r.amount) })),
    refundInProgress,
    canRefund: row.status === "paid" && !!row.payment && !refundInProgress && row.payment?.status === "paid",
  };
}

/** Finds a plan purchase or, failing that, an add-on purchase by id, in the shared view. */
async function findPurchase(id: string) {
  const plan = await prisma.planPurchase.findUnique({ where: { id }, include: purchaseInclude });
  if (plan) return { view: view(plan), paymentId: plan.payment?.id ?? null, status: plan.status, amount: Number(plan.amount) };
  const addOn = await prisma.addOnPurchase.findUnique({ where: { id }, include: addOnInclude });
  if (addOn) return { view: addOnView(addOn), paymentId: addOn.payment?.id ?? null, status: addOn.status, amount: Number(addOn.amount) };
  return null;
}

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
  const { organizerId, status, kind, page, pageSize } = parsed.data;
  const where: Prisma.PlanPurchaseWhereInput = { ...(organizerId ? { organizerId } : {}), ...(status ? { status } : {}) };
  const addOnWhere: Prisma.AddOnPurchaseWhereInput = { ...(organizerId ? { organizerId } : {}), ...(status ? { status } : {}) };
  // Plan purchases and add-on purchases in one list, newest first.
  const take = page * pageSize;
  const wantPlans = kind !== "add_on";
  const wantAddOns = kind !== "plan";
  // What came in and what went back, whatever the type and status filters show.
  const ofOrganizer = organizerId ? { organizerId } : {};
  const [rows, total, addOns, addOnTotal, money] = await Promise.all([
    wantPlans ? prisma.planPurchase.findMany({ where, include: purchaseInclude, orderBy: { createdAt: "desc" }, take }) : Promise.resolve([]),
    wantPlans ? prisma.planPurchase.count({ where }) : Promise.resolve(0),
    wantAddOns ? prisma.addOnPurchase.findMany({ where: addOnWhere, include: addOnInclude, orderBy: { createdAt: "desc" }, take }) : Promise.resolve([]),
    wantAddOns ? prisma.addOnPurchase.count({ where: addOnWhere }) : Promise.resolve(0),
    prisma.payment.aggregate({
      where: { status: { in: ["paid", "partially_refunded", "refunded"] }, OR: [{ planPurchase: ofOrganizer }, { addOnPurchase: ofOrganizer }] },
      _sum: { amount: true, refundedAmount: true },
    }),
  ]);
  const merged = [...rows.map(view), ...addOns.map(addOnView)].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  res.json({ purchases: merged.slice((page - 1) * pageSize, take), total: total + addOnTotal, page, pageSize, received: Number(money._sum.amount ?? 0), refunded: Number(money._sum.refundedAmount ?? 0) });
});

const refundSchema = z.object({
  reason: z.enum(["CUSTOMER_REQUEST", "DUPLICATE_PAYMENT", "ADMINISTRATIVE", "OTHER"]),
  reasonNote: z.string().trim().min(3, "Add a short note explaining the refund").max(1000),
  idempotencyKey: z.string().min(8).max(200),
});

router.post("/:id/refund", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = refundSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const row = await findPurchase(req.params.id);
  if (!row) return res.status(404).json({ error: "Plan purchase not found" });
  const current = row.view;
  // A replay of the same request returns the refund already created for it.
  const replay = row.paymentId ? await prisma.refund.findUnique({ where: { paymentId_idempotencyKey: { paymentId: row.paymentId, idempotencyKey: parsed.data.idempotencyKey } } }) : null;
  if (!replay) {
    if (row.status === "refunded") return res.status(409).json({ error: "This purchase has already been refunded", code: "ALREADY_REFUNDED" });
    if (row.status !== "paid") return res.status(409).json({ error: "Only a paid purchase can be refunded", code: "NOT_PAID" });
    if (!row.paymentId || row.amount <= 0) {
      return res.status(409).json({ error: "This purchase cost nothing (free offer or referral credits), so there is no money to refund. Change the plan instead.", code: "NOTHING_PAID" });
    }
    if (current.refundInProgress) return res.status(409).json({ error: "A refund for this purchase is already in progress", code: "REFUND_IN_PROGRESS" });
  }

  try {
    const { refund, payment } = await requestRefund({
      paymentId: row.paymentId!,
      reason: parsed.data.reason,
      reasonNote: parsed.data.reasonNote,
      idempotencyKey: parsed.data.idempotencyKey,
      requestedByUserId: req.user!.id,
    });
    const updated = await findPurchase(req.params.id);
    res.status(replay ? 200 : 201).json({ refund: { ...refund, amount: Number(refund.amount) }, paymentStatus: payment.status, purchase: updated!.view });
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
  const row = await findPurchase(req.params.id);
  if (!row?.paymentId) return res.status(404).json({ error: "Plan purchase not found" });
  const refund = await prisma.refund.findFirst({ where: { id: req.params.refundId, paymentId: row.paymentId } });
  if (!refund) return res.status(404).json({ error: "Refund not found" });
  const outcome = parsed.data.outcome === "success"
    ? await finalizeRefundSuccess(refund.id, refund.providerRefundId ?? `mock_refund_${refund.id}`)
    : await finalizeRefundFailure(refund.id, "Simulated refund failure for testing");
  const updated = await findPurchase(req.params.id);
  res.json({ refund: { ...outcome.refund, amount: Number(outcome.refund.amount) }, paymentStatus: outcome.payment.status, purchase: updated!.view });
});

export default router;
