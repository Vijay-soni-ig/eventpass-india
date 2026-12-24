import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { RefundError, finalizeRefundFailure, finalizeRefundSuccess, requestRefund } from "../lib/refundService";
import { getPaymentProvider, MockPaymentProvider } from "../lib/payments";
import { expireFeaturedListings, liveFeaturedExhibitorWhere, liveFeaturedWhere } from "../lib/featuredSettlement";
import { platformRoleMayAccess } from "../lib/platformRoles";

// Platform admins see every Featured listing and can return the money for a paid one (in full). Global, so Super Admin only.
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const PAGE_SIZE = 25;

const SELECT = {
  id: true, organizerId: true, eventId: true, exhibitorBusinessId: true, status: true, days: true, amount: true, currency: true,
  startsAt: true, endsAt: true, payBy: true, paidAt: true, refundedAt: true, createdAt: true, paymentId: true,
  event: { select: { title: true } },
  organizer: { select: { name: true } },
  exhibitorBusiness: { select: { companyName: true } },
  payment: { select: { status: true, refunds: { select: { status: true }, orderBy: { createdAt: "desc" as const } } } },
} satisfies Prisma.FeaturedListingSelect;

const REFUND_ON_THE_WAY = ["REQUESTED", "PROCESSING"];

/** Paid but never started, and the money has not gone back: someone has to look at it. */
const unstartedWhere: Prisma.FeaturedListingWhereInput = { paidAt: { not: null }, startsAt: null, status: { not: "REFUNDED" } };

const FILTERS: Record<string, Prisma.FeaturedListingWhereInput> = {
  all: {},
  active: { status: "ACTIVE" },
  awaiting_payment: { status: "AWAITING_PAYMENT" },
  not_started: unstartedWhere,
  ended: { status: "EXPIRED", startsAt: { not: null } },
  unpaid: { status: "EXPIRED", paidAt: null },
  refunded: { status: "REFUNDED" },
};

const listQuerySchema = z.object({
  status: z.enum(["all", "active", "awaiting_payment", "not_started", "ended", "unpaid", "refunded"]).default("all"),
  kind: z.enum(["all", "event", "exhibitor"]).default("all"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

router.get("/", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid Featured listing filter" });
  const { status, kind, page } = parsed.data;
  await expireFeaturedListings();
  const where: Prisma.FeaturedListingWhereInput = {
    AND: [FILTERS[status], kind === "event" ? { eventId: { not: null } } : kind === "exhibitor" ? { exhibitorBusinessId: { not: null } } : {}],
  };
  const showingWhere: Prisma.FeaturedListingWhereInput = { OR: [liveFeaturedWhere(), liveFeaturedExhibitorWhere()] };
  const [rows, total, showing, unstarted, collected] = await Promise.all([
    prisma.featuredListing.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: SELECT }),
    prisma.featuredListing.count({ where }),
    prisma.featuredListing.count({ where: showingWhere }),
    prisma.featuredListing.count({ where: unstartedWhere }),
    prisma.featuredListing.aggregate({ where: { paidAt: { not: null }, status: { not: "REFUNDED" } }, _sum: { amount: true } }),
  ]);
  const showingIds = new Set((await prisma.featuredListing.findMany({ where: { AND: [showingWhere, { id: { in: rows.map((r) => r.id) } }] }, select: { id: true } })).map((r) => r.id));
  const mayRefund = platformRoleMayAccess(req.user!.platformRole, "POST", "/featured-listings", req.user!.platformPermissions);
  return res.json({
    listings: rows.map(({ event, organizer, exhibitorBusiness, payment, amount, ...r }) => {
      const refunds = payment?.refunds ?? [];
      const refundInProgress = refunds.some((x) => REFUND_ON_THE_WAY.includes(x.status));
      return {
        ...r,
        amount: Number(amount),
        kind: r.eventId ? "event" : "exhibitor",
        eventTitle: event?.title ?? null,
        organizerName: organizer?.name ?? exhibitorBusiness?.companyName ?? null,
        /** On the public site right now. An ACTIVE run is not shown while its event or business is hidden. */
        showing: showingIds.has(r.id),
        refundInProgress,
        lastRefundFailed: !refundInProgress && refunds[0]?.status === "FAILED",
        canRefund: mayRefund && r.paidAt !== null && r.status !== "REFUNDED" && payment?.status === "paid" && !refundInProgress,
      };
    }),
    total,
    page,
    pageSize: PAGE_SIZE,
    showing,
    unstarted,
    /** Featured money taken and not returned. */
    collected: Number(collected._sum.amount ?? 0),
  });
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
    // The listing stops showing while the refund is on the way (liveFeaturedWhere) and becomes REFUNDED when the gateway
    // confirms. If the gateway refuses, it shows again for the days that are left.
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
