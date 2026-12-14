import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";

/**
 * Platform admin: fee & tax rules for new payments. Mounted under /api/platform
 * (requireAuth + requirePlatformAdmin are applied by the parent router).
 *
 * Pricing versions are immutable once created (payments reference them), so
 * "changing the fees" always means publishing a NEW version and retiring the
 * ones before it. Old payments keep the rules they were charged under.
 */
const router = Router();

const money = (v: Prisma.Decimal | null) => (v == null ? null : Number(v));

function serialize(v: {
  id: string;
  code: string;
  description: string | null;
  platformFeeType: string;
  platformFeePercent: Prisma.Decimal | null;
  platformFeeFixedAmount: Prisma.Decimal | null;
  feePaidBy: string;
  taxMode: string;
  taxPercent: Prisma.Decimal | null;
  taxBasis: string | null;
  processingFeePercent: Prisma.Decimal | null;
  currency: string;
  effectiveFrom: Date;
  active: boolean;
  createdAt: Date;
}) {
  return {
    ...v,
    platformFeePercent: money(v.platformFeePercent),
    platformFeeFixedAmount: money(v.platformFeeFixedAmount),
    taxPercent: money(v.taxPercent),
    processingFeePercent: money(v.processingFeePercent),
  };
}

router.get("/", async (_req, res) => {
  const versions = await prisma.pricingVersion.findMany({ orderBy: { effectiveFrom: "desc" } });
  const usage = await prisma.payment.groupBy({
    by: ["pricingVersionId"],
    where: { pricingVersionId: { in: versions.map((v) => v.id) } },
    _count: { _all: true },
  });
  const paymentsBy = new Map(usage.map((u) => [u.pricingVersionId, u._count._all]));
  const now = new Date();
  const current = versions.find((v) => v.active && v.effectiveFrom <= now) ?? null;
  res.json({
    currentId: current?.id ?? null,
    versions: versions.map((v) => ({ ...serialize(v), paymentCount: paymentsBy.get(v.id) ?? 0 })),
  });
});

const percent = z.number().min(0).max(100);

const createSchema = z
  .object({
    description: z.string().trim().max(200).optional(),
    platformFeeType: z.enum(["none", "fixed", "percentage", "percentage_plus_fixed"]),
    platformFeePercent: percent.optional(),
    platformFeeFixedAmount: z.number().min(0).max(1_000_000).optional(),
    feePaidBy: z.enum(["organizer", "attendee"]),
    processingFeePercent: percent.optional(),
    taxMode: z.enum(["none", "configured"]),
    taxPercent: percent.optional(),
    taxBasis: z.enum(["base_amount", "base_plus_fee"]).optional(),
    /** Required when this starts charging a platform fee: the public pages promise 0% commission today. */
    acknowledgedPublicTerms: z.boolean().optional(),
  })
  .superRefine((d, ctx) => {
    const needsPercent = d.platformFeeType === "percentage" || d.platformFeeType === "percentage_plus_fixed";
    const needsFixed = d.platformFeeType === "fixed" || d.platformFeeType === "percentage_plus_fixed";
    if (needsPercent && d.platformFeePercent == null) ctx.addIssue({ code: "custom", message: "Enter the platform fee percentage", path: ["platformFeePercent"] });
    if (needsFixed && d.platformFeeFixedAmount == null) ctx.addIssue({ code: "custom", message: "Enter the fixed platform fee amount", path: ["platformFeeFixedAmount"] });
    if (d.taxMode === "configured" && (d.taxPercent == null || !d.taxBasis)) {
      ctx.addIssue({ code: "custom", message: "Enter the tax percentage and what it applies to", path: ["taxPercent"] });
    }
  });

router.post("/", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const d = parsed.data;
  const needsPercent = d.platformFeeType === "percentage" || d.platformFeeType === "percentage_plus_fixed";
  const needsFixed = d.platformFeeType === "fixed" || d.platformFeeType === "percentage_plus_fixed";

  // Starting to charge makes the written "0% commission" promises (Terms, Refund policy) untrue, so the admin must confirm they were updated.
  const current = await prisma.pricingVersion.findFirst({ where: { active: true, effectiveFrom: { lte: new Date() } }, orderBy: { effectiveFrom: "desc" } });
  const startsCharging = d.platformFeeType !== "none" && (!current || current.platformFeeType === "none");
  if (startsCharging && !d.acknowledgedPublicTerms) {
    return res.status(400).json({ error: "Update the Terms of Service and Refund policy, then confirm it, before you start charging a platform fee. They say 0% commission today." });
  }

  const code = `fees-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 7)}`;
  const { created, retired } = await prisma.$transaction(async (tx) => {
    const previous = await tx.pricingVersion.findMany({ where: { active: true }, select: { id: true } });
    const next = await tx.pricingVersion.create({
      data: {
        code,
        description: d.description || null,
        platformFeeType: d.platformFeeType,
        platformFeePercent: needsPercent ? d.platformFeePercent : null,
        platformFeeFixedAmount: needsFixed ? d.platformFeeFixedAmount : null,
        feePaidBy: d.feePaidBy,
        processingFeePercent: d.processingFeePercent ?? null,
        taxMode: d.taxMode,
        taxPercent: d.taxMode === "configured" ? d.taxPercent : null,
        taxBasis: d.taxMode === "configured" ? d.taxBasis : null,
        effectiveFrom: new Date(),
        active: true,
      },
    });
    await tx.pricingVersion.updateMany({ where: { id: { in: previous.map((p) => p.id) } }, data: { active: false } });
    return { created: next, retired: previous.map((p) => p.id) };
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.pricing_version_published",
    entityType: "PricingVersion",
    entityId: created.id,
    metadata: { code, retired, rules: d, startedCharging: startsCharging },
  });
  res.status(201).json({ version: serialize(created) });
});

export default router;
