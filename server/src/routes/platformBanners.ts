import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { eventMutationRateLimit, platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { MAX_LIVE_BANNERS, dayBoundary, eventCanBePromoted, liveBannerWhere } from "../lib/homepageBanners";
import {
  expireUnpaidBanners,
  findClash,
  hasTimeToPay,
  heldBannersBetween,
  isValidSlot,
  loadRates,
  lockBannerSlots,
  normalizeCity,
  paymentDeadline,
  quoteBanner,
  SLOT_COUNT,
} from "../lib/bannerSlots";
import { RefundError, finalizeRefundFailure, finalizeRefundSuccess, requestRefund } from "../lib/refundService";
import { getPaymentProvider, MockPaymentProvider } from "../lib/payments";

// Platform admins review homepage banner requests, set the rate card and refund paid banners. Global, so Super Admin only
// (same convention as the city catalogue).
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const SELECT = {
  id: true,
  organizerId: true,
  eventId: true,
  imageUrl: true,
  altText: true,
  status: true,
  startsAt: true,
  endsAt: true,
  sortOrder: true,
  requestNote: true,
  reviewNote: true,
  reviewedAt: true,
  createdAt: true,
  slot: true,
  targetCity: true,
  days: true,
  ratePerDay: true,
  amount: true,
  currency: true,
  complimentary: true,
  payBy: true,
  paidAt: true,
  refundedAt: true,
  paymentId: true,
  payment: { select: { status: true, refundedAmount: true } },
  organizer: { select: { id: true, name: true } },
  event: { select: { id: true, title: true, status: true, visibility: true, archivedAt: true, endDate: true } },
} as const;

type Row = {
  amount: { toString(): string } | number;
  ratePerDay: { toString(): string } | number | null;
  payment: { status: string; refundedAmount: { toString(): string } | number } | null;
};

/** Money columns are Decimal; the browser gets plain numbers. */
function view<T extends Row>(row: T) {
  return {
    ...row,
    amount: Number(row.amount),
    ratePerDay: row.ratePerDay === null ? null : Number(row.ratePerDay),
    payment: row.payment ? { status: row.payment.status, refundedAmount: Number(row.payment.refundedAmount) } : null,
  };
}

const STATUSES = ["PENDING", "AWAITING_PAYMENT", "APPROVED", "REJECTED", "PAUSED", "WITHDRAWN", "EXPIRED", "REFUNDED"] as const;

const listQuery = z.object({
  status: z.enum([...STATUSES, "ALL"]).default("PENDING"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

router.get("/", async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { status, page, limit } = parsed.data;
  await expireUnpaidBanners();
  const where = status === "ALL" ? {} : { status };
  const [banners, total, pending, awaitingPayment, live, revenue] = await Promise.all([
    prisma.homepageBanner.findMany({ where, orderBy: [{ sortOrder: "asc" }, { startsAt: "asc" }], skip: (page - 1) * limit, take: limit, select: SELECT }),
    prisma.homepageBanner.count({ where }),
    prisma.homepageBanner.count({ where: { status: "PENDING" } }),
    prisma.homepageBanner.count({ where: { status: "AWAITING_PAYMENT" } }),
    prisma.homepageBanner.count({ where: liveBannerWhere() }),
    // Money collected for banners and not returned.
    prisma.homepageBanner.aggregate({ where: { paidAt: { not: null }, status: { not: "REFUNDED" } }, _sum: { amount: true } }),
  ]);
  return res.json({
    banners: banners.map(view),
    total,
    page,
    pageSize: limit,
    pending,
    awaitingPayment,
    live,
    maxLive: MAX_LIVE_BANNERS,
    revenue: Number(revenue._sum.amount ?? 0),
  });
});

// ---------- Rate card ----------

router.get("/rates", async (_req, res) => {
  res.json({ rates: await loadRates(), slotCount: SLOT_COUNT });
});

const rateSchema = z
  .object({
    rates: z
      .array(
        z.object({
          slot: z.number().int().min(1).max(SLOT_COUNT),
          perDayAllIndia: z.number().min(0).max(1_000_000),
          perDayCity: z.number().min(0).max(1_000_000),
        }),
      )
      .min(1)
      .max(SLOT_COUNT),
  })
  .strict();

// Changing the card never changes what an organizer was already quoted: each banner keeps the price fixed when it was requested.
router.put("/rates", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = rateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const slots = parsed.data.rates.map((r) => r.slot);
  if (new Set(slots).size !== slots.length) return res.status(400).json({ error: "Each position can appear only once." });
  const before = await loadRates();
  await prisma.$transaction(
    parsed.data.rates.map((r) =>
      prisma.homepageBannerRate.update({ where: { slot: r.slot }, data: { perDayAllIndia: r.perDayAllIndia, perDayCity: r.perDayCity, updatedById: req.user!.id } }),
    ),
  );
  await logAudit({ actorUserId: req.user!.id, action: "homepage_banner.rates_changed", entityType: "HomepageBannerRate", entityId: "rate-card", metadata: { before, after: parsed.data.rates } });
  return res.json({ rates: await loadRates(), slotCount: SLOT_COUNT });
});

// ---------- Review ----------

const reviewSchema = z
  .object({
    status: z.enum(["APPROVED", "REJECTED", "PAUSED"]).optional(),
    reviewNote: z.string().trim().max(500).nullable().optional(),
    startsOn: z.string().trim().max(10).optional(),
    endsOn: z.string().trim().max(10).optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    slot: z.number().int().min(1).max(SLOT_COUNT).optional(),
    city: z.string().trim().max(120).nullable().optional(),
    /** Waive the fee: the banner goes straight to APPROVED. A reason is required. */
    complimentary: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change." });

class Refusal extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

router.patch("/:id", eventMutationRateLimit, async (req, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const input = parsed.data;

  try {
    const banner = await prisma.$transaction(async (tx) => {
      // One review or payment at a time decides who gets a position.
      await lockBannerSlots(tx);
      const existing = await tx.homepageBanner.findUnique({ where: { id: req.params.id }, select: SELECT });
      if (!existing) throw new Refusal(404, "Banner not found");
      if (existing.status === "WITHDRAWN") throw new Refusal(409, "The organizer withdrew this request.");
      if (existing.status === "REFUNDED") throw new Refusal(409, "This banner was refunded.");

      const paid = existing.paidAt !== null;
      const now = new Date();
      const data: Record<string, unknown> = {};

      let startsAt = existing.startsAt;
      let endsAt = existing.endsAt;
      if (input.startsOn !== undefined) {
        const d = dayBoundary(input.startsOn, "start");
        if (!d) throw new Refusal(400, "Choose a valid start date.");
        startsAt = d;
      }
      if (input.endsOn !== undefined) {
        const d = dayBoundary(input.endsOn, "end");
        if (!d) throw new Refusal(400, "Choose a valid end date.");
        endsAt = d;
      }
      if (endsAt.getTime() <= startsAt.getTime()) throw new Refusal(400, "The end must be after the start.");
      const datesChanged = startsAt.getTime() !== existing.startsAt.getTime() || endsAt.getTime() !== existing.endsAt.getTime();

      let slot = existing.slot;
      let targetCity = existing.targetCity;
      if (input.slot !== undefined) {
        if (!isValidSlot(input.slot)) throw new Refusal(400, "Choose a banner position from 1 to 5.");
        slot = input.slot;
      }
      if (input.city !== undefined) targetCity = normalizeCity(input.city);
      const placementChanged = slot !== existing.slot || targetCity !== existing.targetCity;

      // What the organizer paid for (days, position, audience) cannot change under them.
      if (paid && (datesChanged || placementChanged)) throw new Refusal(409, "This banner is already paid for, so its dates and position can't be changed. Refund it and ask the organizer to request again.");

      if (datesChanged) {
        data.startsAt = startsAt;
        data.endsAt = endsAt;
      }
      if (placementChanged) {
        data.slot = slot;
        data.targetCity = targetCity;
      }
      // A different position or length of run is re-priced from the current rate card (nothing is paid yet).
      if ((datesChanged || placementChanged) && slot !== null && !existing.complimentary) {
        const rate = (await loadRates(tx)).find((r) => r.slot === slot);
        if (!rate) throw new Refusal(400, "That banner position is not for sale.");
        const quote = quoteBanner(rate, targetCity, startsAt, endsAt);
        data.days = quote.days;
        data.ratePerDay = quote.ratePerDay;
        data.amount = quote.amount;
      }
      if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
      if (input.reviewNote !== undefined) data.reviewNote = input.reviewNote || null;

      const reviewing = input.status !== undefined;
      let nextStatus: string = existing.status;
      if (reviewing) {
        data.reviewedById = req.user!.id;
        data.reviewedAt = now;
        nextStatus = input.status!;
      }

      if (nextStatus === "REJECTED" && paid) throw new Refusal(409, "This banner is paid for. Refund it instead, or pause it.");
      if (nextStatus === "APPROVED") {
        if (existing.status === "AWAITING_PAYMENT" && !input.complimentary) throw new Refusal(409, "Already approved. It goes live when the organizer pays.");
        if (!eventCanBePromoted(existing.event, now)) throw new Refusal(409, "This event is no longer public and published, so it can't be promoted.");
        if (endsAt.getTime() <= now.getTime()) throw new Refusal(409, "The banner's dates are already over.");

        // A position can be held by one banner at a time for an audience and days.
        if (slot !== null) {
          const held = await heldBannersBetween(tx, startsAt, endsAt, now);
          if (findClash({ slot, targetCity, startsAt, endsAt, excludeId: existing.id }, held)) {
            throw new Refusal(409, "That position is already booked for some of those days by another banner. Change the position or the dates first.");
          }
        }

        const effectiveAmount = Number((data.amount as number | undefined) ?? existing.amount);
        const complimentary = input.complimentary === true || existing.complimentary;
        if (input.complimentary === true && !(input.reviewNote ?? existing.reviewNote)) throw new Refusal(400, "Add a note saying why the fee is waived.");
        if (input.complimentary === true) data.complimentary = true;

        const needsPayment = slot !== null && effectiveAmount > 0 && !complimentary && !paid;
        if (needsPayment) {
          if (!hasTimeToPay(now, startsAt)) throw new Refusal(409, "There is too little time before the start for the organizer to pay. Ask them to choose later dates, or waive the fee.");
          nextStatus = "AWAITING_PAYMENT";
          data.payBy = paymentDeadline(now, startsAt);
        } else {
          data.payBy = null;
          // Legacy banners (no position) keep the old cap on how many are live at once.
          if (slot === null) {
            const liveNow = startsAt.getTime() <= now.getTime() && endsAt.getTime() > now.getTime();
            if (liveNow) {
              const othersLive = await tx.homepageBanner.count({ where: { ...liveBannerWhere(now), NOT: { id: existing.id } } });
              if (othersLive >= MAX_LIVE_BANNERS) throw new Refusal(409, `${MAX_LIVE_BANNERS} banners are already live. Pause one first, or start this one later.`);
            }
          }
        }
      }
      data.status = nextStatus;

      const updated = await tx.homepageBanner.update({ where: { id: existing.id }, data, select: SELECT });
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: "homepage_banner.reviewed",
          entityType: "HomepageBanner",
          entityId: existing.id,
          metadata: {
            organizerId: existing.organizerId,
            eventId: existing.eventId,
            from: existing.status,
            to: updated.status,
            startsAt: updated.startsAt.toISOString(),
            endsAt: updated.endsAt.toISOString(),
            slot: updated.slot,
            amount: Number(updated.amount),
            complimentary: updated.complimentary,
          },
        },
      });
      return updated;
    });
    return res.json({ banner: view(banner) });
  } catch (error) {
    if (error instanceof Refusal) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

// ---------- Refunds ----------

const refundSchema = z.object({
  reason: z.enum(["CUSTOMER_REQUEST", "DUPLICATE_PAYMENT", "ADMINISTRATIVE", "OTHER"]),
  reasonNote: z.string().trim().min(3, "Add a short note explaining the refund").max(1000),
  idempotencyKey: z.string().min(8).max(200),
});

// Returns the money for a paid banner in full. The banner stops showing once the gateway confirms the refund.
router.post("/:id/refund", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = refundSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const row = await prisma.homepageBanner.findUnique({ where: { id: req.params.id }, select: { id: true, status: true, paidAt: true, paymentId: true, amount: true } });
  if (!row) return res.status(404).json({ error: "Banner not found" });
  if (row.status === "REFUNDED") return res.status(409).json({ error: "This banner has already been refunded", code: "ALREADY_REFUNDED" });
  if (!row.paidAt || !row.paymentId || Number(row.amount) <= 0) return res.status(409).json({ error: "Nothing was paid for this banner, so there is nothing to refund.", code: "NOTHING_PAID" });

  try {
    const { refund, payment } = await requestRefund({
      paymentId: row.paymentId,
      reason: parsed.data.reason,
      reasonNote: parsed.data.reasonNote,
      idempotencyKey: parsed.data.idempotencyKey,
      requestedByUserId: req.user!.id,
    });
    // Stop it showing right away; the status becomes REFUNDED when the gateway confirms.
    await prisma.homepageBanner.updateMany({ where: { id: row.id, status: { in: ["APPROVED", "PAUSED"] } }, data: { status: "PAUSED" } });
    const updated = await prisma.homepageBanner.findUniqueOrThrow({ where: { id: row.id }, select: SELECT });
    return res.status(201).json({ refund: { ...refund, amount: Number(refund.amount) }, paymentStatus: payment.status, banner: view(updated) });
  } catch (error) {
    if (error instanceof RefundError) return res.status(error.code === "REFUND_NOT_FOUND" ? 404 : 409).json({ error: error.message, code: error.code });
    throw error;
  }
});

const mockCompleteSchema = z.object({ outcome: z.enum(["success", "failure"]) });

/** Dev/test only: settles a pending mock-gateway refund, standing in for the gateway's refund webhook. */
router.post("/:id/refunds/:refundId/mock-complete", platformAdminMutationRateLimit, async (req, res) => {
  if (!(getPaymentProvider() instanceof MockPaymentProvider)) return res.status(403).json({ error: "Mock refund completion is only available when PAYMENT_PROVIDER=mock" });
  const parsed = mockCompleteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const row = await prisma.homepageBanner.findUnique({ where: { id: req.params.id }, select: { paymentId: true } });
  if (!row?.paymentId) return res.status(404).json({ error: "Banner not found" });
  const refund = await prisma.refund.findFirst({ where: { id: req.params.refundId, paymentId: row.paymentId } });
  if (!refund) return res.status(404).json({ error: "Refund not found" });
  const outcome =
    parsed.data.outcome === "success"
      ? await finalizeRefundSuccess(refund.id, refund.providerRefundId ?? `mock_refund_${refund.id}`)
      : await finalizeRefundFailure(refund.id, "Simulated refund failure for testing");
  const updated = await prisma.homepageBanner.findUniqueOrThrow({ where: { id: req.params.id }, select: SELECT });
  return res.json({ refund: { ...outcome.refund, amount: Number(outcome.refund.amount) }, paymentStatus: outcome.payment.status, banner: view(updated) });
});

export default router;
