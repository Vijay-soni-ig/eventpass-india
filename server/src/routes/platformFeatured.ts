import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { RefundError, finalizeRefundFailure, finalizeRefundSuccess, requestRefund } from "../lib/refundService";
import { getPaymentProvider, MockPaymentProvider } from "../lib/payments";
import { expireFeaturedListings } from "../lib/featuredSettlement";

// Platform admins see every Featured listing and can return the money for a paid one (in full). Global, so Super Admin only.
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const SELECT = {
  id: true, organizerId: true, eventId: true, status: true, days: true, amount: true, currency: true, startsAt: true, endsAt: true, paidAt: true, refundedAt: true, createdAt: true, paymentId: true,
  event: { select: { title: true } },
  organizer: { select: { name: true } },
  exhibitorBusiness: { select: { companyName: true } },
} as const;

router.get("/", async (_req, res) => {
  await expireFeaturedListings();
  const rows = await prisma.featuredListing.findMany({ orderBy: { createdAt: "desc" }, take: 200, select: SELECT });
  return res.json({ listings: rows.map(({ event, organizer, exhibitorBusiness, amount, ...r }) => ({ ...r, amount: Number(amount), kind: event ? "event" : "exhibitor", eventTitle: event?.title ?? null, organizerName: organizer?.name ?? exhibitorBusiness?.companyName ?? null })) });
});

const refundSchema = z.object({
  reason: z.enum(["CUSTOMER_REQUEST", "DUPLICATE_PAYMENT", "ADMINISTRATIVE", "OTHER"]),
  reasonNote: z.string().trim().min(3, "Add a short note explaining the refund").max(1000),
  idempotencyKey: z.string().min(8).max(200),
});

router.post("/:id/refund", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = refundSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const row = await prisma.featuredListing.findUnique({ where: { id: req.params.id }, select: { id: true, status: true, paidAt: true, paymentId: true } });
  if (!row) return res.status(404).json({ error: "Listing not found" });
  if (row.status === "REFUNDED") return res.status(409).json({ error: "This listing has already been refunded", code: "ALREADY_REFUNDED" });
  if (!row.paidAt || !row.paymentId) return res.status(409).json({ error: "Nothing was paid for this listing, so there is nothing to refund.", code: "NOTHING_PAID" });
  try {
    const { refund, payment } = await requestRefund({
      paymentId: row.paymentId,
      reason: parsed.data.reason,
      reasonNote: parsed.data.reasonNote,
      idempotencyKey: parsed.data.idempotencyKey,
      requestedByUserId: req.user!.id,
    });
    // Stop featuring right away; the status becomes REFUNDED when the gateway confirms.
    await prisma.featuredListing.updateMany({ where: { id: row.id, status: "ACTIVE" }, data: { endsAt: new Date() } });
    return res.status(201).json({ refund: { ...refund, amount: Number(refund.amount) }, paymentStatus: payment.status });
  } catch (error) {
    if (error instanceof RefundError) return res.status(error.code === "REFUND_NOT_FOUND" ? 404 : 409).json({ error: error.message, code: error.code });
    throw error;
  }
});

/** Dev/test only: settles a pending mock-gateway refund, standing in for the gateway's refund webhook. */
router.post("/:id/refunds/:refundId/mock-complete", platformAdminMutationRateLimit, async (req, res) => {
  if (!(getPaymentProvider() instanceof MockPaymentProvider)) return res.status(403).json({ error: "Mock refund completion is only available when PAYMENT_PROVIDER=mock" });
  const parsed = z.object({ outcome: z.enum(["success", "failure"]) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const row = await prisma.featuredListing.findUnique({ where: { id: req.params.id }, select: { paymentId: true } });
  if (!row?.paymentId) return res.status(404).json({ error: "Listing not found" });
  const refund = await prisma.refund.findFirst({ where: { id: req.params.refundId, paymentId: row.paymentId } });
  if (!refund) return res.status(404).json({ error: "Refund not found" });
  const outcome = parsed.data.outcome === "success"
    ? await finalizeRefundSuccess(refund.id, refund.providerRefundId ?? `mock_refund_${refund.id}`)
    : await finalizeRefundFailure(refund.id, "Simulated refund failure for testing");
  return res.json({ refund: { ...outcome.refund, amount: Number(outcome.refund.amount) }, paymentStatus: outcome.payment.status });
});

export default router;
