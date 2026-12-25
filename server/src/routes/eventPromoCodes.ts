import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { withLockedEventAccess } from "../lib/lockedEventAccess";
import { logAudit } from "../lib/audit";
import { eventTicketMutationRateLimit } from "../middleware/rateLimit";
import { PROMO_CODE_PATTERN, countPromoRedemptions, countPromoRedemptionsMany, normalizePromoCode } from "../lib/promoCodes";
import { MAX_GROUP_DISCOUNT_TIERS, listGroupTiers } from "../lib/groupDiscounts";

const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const money = z.number().finite().min(0.01).max(99999999.99)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Amount can have at most 2 decimal places");

const createSchema = z.object({
  eventId: z.string().uuid(),
  code: z.string().trim().max(40).transform(normalizePromoCode).refine((v) => PROMO_CODE_PATTERN.test(v), "Use 3 to 32 letters, numbers, dashes or underscores"),
  discountType: z.enum(["PERCENT", "FIXED"]),
  discountValue: money,
  maxRedemptions: z.number().int().min(1).max(1000000).nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  /** Visitor tickets (the default), stall bookings, or both. */
  appliesTo: z.enum(["TICKETS", "STALLS", "ALL"]).default("TICKETS"),
}).superRefine((body, ctx) => {
  if (body.discountType === "PERCENT" && (body.discountValue < 1 || body.discountValue > 100)) {
    ctx.addIssue({ code: "custom", path: ["discountValue"], message: "A percentage discount must be between 1 and 100" });
  }
  if (body.startsAt && body.expiresAt && new Date(body.startsAt) >= new Date(body.expiresAt)) {
    ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Expiry must be after the start" });
  }
});

/** The discount itself is fixed once created; only whether and when it can be used can change. */
const updateSchema = z.object({
  active: z.boolean().optional(),
  maxRedemptions: z.number().int().min(1).max(1000000).nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
}).strict();

const MODULE_DISABLED = "Ticketing module is not enabled for this event";

/** Promo codes belong to ticketing: with the module off, the API refuses them too, not just the screen. */
async function ticketingEnabled(tx: Prisma.TransactionClient, eventId: string): Promise<boolean> {
  const enablement = await tx.eventModuleEnablement.findFirst({ where: { eventId, moduleType: "TICKETING", enabled: true }, select: { id: true } });
  return enablement !== null;
}

/** Uses count visitor ticket orders and stall bookings together, the same way checkout does. */
async function withRedemptions<T extends { id: string }>(promos: T[]) {
  if (promos.length === 0) return [];
  const counts = await countPromoRedemptionsMany(prisma, promos.map((p) => p.id));
  return promos.map((promo) => ({ ...promo, redemptions: counts.get(promo.id) ?? 0 }));
}

const groupTiersSchema = z.object({
  eventId: z.string().uuid(),
  tiers: z.array(z.object({
    minQuantity: z.number().int().min(2, "A group needs at least 2 tickets").max(1000),
    percentOff: z.number().finite().min(1, "The discount must be at least 1%").max(90, "The discount can be at most 90%")
      .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Use at most 2 decimal places"),
  }).strict()).max(MAX_GROUP_DISCOUNT_TIERS, `Up to ${MAX_GROUP_DISCOUNT_TIERS} group discounts per event`),
}).strict().superRefine((body, ctx) => {
  const sizes = body.tiers.map((tier) => tier.minQuantity);
  if (new Set(sizes).size !== sizes.length) ctx.addIssue({ code: "custom", path: ["tiers"], message: "Each group size can appear only once" });
  // A bigger group must never get a smaller discount than a smaller group.
  const sorted = [...body.tiers].sort((a, b) => a.minQuantity - b.minQuantity);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].percentOff <= sorted[i - 1].percentOff) {
      ctx.addIssue({ code: "custom", path: ["tiers"], message: "A bigger group must get a bigger discount" });
      break;
    }
  }
});

/** Automatic discounts for buying several tickets in one order. Read with the promo codes; saved as a whole list. */
router.get("/group-discounts", async (req, res) => {
  const eventId = z.string().uuid().safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const access = await withLockedEventAccess(eventId.data, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    return { kind: "ok", tiers: await listGroupTiers(tx, event.id) } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  return res.json({ tiers: access.tiers });
});

router.put("/group-discounts", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = groupTiersSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const body = parsed.data;
  const access = await withLockedEventAccess(body.eventId, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const before = await listGroupTiers(tx, event.id);
    // Orders already placed keep the tier they got (stored on the order), so replacing the list is safe.
    await tx.eventGroupDiscount.deleteMany({ where: { eventId: event.id } });
    if (body.tiers.length > 0) {
      await tx.eventGroupDiscount.createMany({ data: body.tiers.map((tier) => ({ eventId: event.id, minQuantity: tier.minQuantity, percentOff: tier.percentOff })) });
    }
    return { kind: "ok", before, tiers: await listGroupTiers(tx, event.id) } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  await logAudit({
    actorUserId: req.user!.id, action: "eventGroupDiscount.updated", entityType: "Event", entityId: body.eventId,
    metadata: { before: access.before, after: access.tiers },
  });
  return res.json({ tiers: access.tiers });
});

router.get("/", async (req, res) => {
  const eventId = z.string().uuid().safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const access = await withLockedEventAccess(eventId.data, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    return { kind: "ok", promos: await tx.eventPromoCode.findMany({ where: { eventId: event.id }, orderBy: { createdAt: "desc" } }) } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  return res.json({ promoCodes: await withRedemptions(access.promos) });
});

router.post("/", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const body = parsed.data;
  const access = await withLockedEventAccess(body.eventId, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const clash = await tx.eventPromoCode.findUnique({ where: { eventId_code: { eventId: event.id, code: body.code } }, select: { id: true } });
    if (clash) return { kind: "exists" } as const;
    const promo = await tx.eventPromoCode.create({
      data: {
        eventId: event.id,
        code: body.code,
        discountType: body.discountType,
        discountValue: body.discountValue,
        maxRedemptions: body.maxRedemptions ?? null,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        appliesTo: body.appliesTo,
        createdByUserId: req.user!.id,
      },
    });
    return { kind: "created", promo } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  if (access.kind === "exists") return res.status(409).json({ error: "This code already exists for this event" });
  await logAudit({
    actorUserId: req.user!.id, action: "eventPromoCode.created", entityType: "EventPromoCode", entityId: access.promo.id,
    metadata: { eventId: body.eventId, code: access.promo.code, discountType: body.discountType, discountValue: body.discountValue, maxRedemptions: body.maxRedemptions ?? null, appliesTo: body.appliesTo },
  });
  return res.status(201).json({ promoCode: { ...access.promo, redemptions: 0 } });
});

router.patch("/:id", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const scope = await prisma.eventPromoCode.findUnique({ where: { id: req.params.id }, select: { eventId: true } });
  if (!scope) return res.status(404).json({ error: "Promo code not found" });
  const body = parsed.data;
  const access = await withLockedEventAccess(scope.eventId, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const existing = await tx.eventPromoCode.findFirst({ where: { id: req.params.id, eventId: event.id } });
    if (!existing) return { kind: "not_found" } as const;
    const startsAt = body.startsAt !== undefined ? (body.startsAt ? new Date(body.startsAt) : null) : existing.startsAt;
    const expiresAt = body.expiresAt !== undefined ? (body.expiresAt ? new Date(body.expiresAt) : null) : existing.expiresAt;
    if (startsAt && expiresAt && startsAt >= expiresAt) return { kind: "invalid", message: "Expiry must be after the start" } as const;
    if (body.maxRedemptions != null) {
      const used = await countPromoRedemptions(tx, existing.id);
      if (body.maxRedemptions < used) return { kind: "invalid", message: `This code has already been used ${used} times, so the limit cannot be lower` } as const;
    }
    const promo = await tx.eventPromoCode.update({
      where: { id: existing.id },
      data: {
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.maxRedemptions !== undefined ? { maxRedemptions: body.maxRedemptions } : {}),
        startsAt, expiresAt,
      },
    });
    return { kind: "updated", promo } as const;
  });
  if (!access || access.kind === "not_found") return res.status(404).json({ error: "Promo code not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  if (access.kind === "invalid") return res.status(400).json({ error: access.message });
  await logAudit({
    actorUserId: req.user!.id, action: "eventPromoCode.updated", entityType: "EventPromoCode", entityId: access.promo.id,
    metadata: { eventId: scope.eventId, changes: body },
  });
  const [withCount] = await withRedemptions([access.promo]);
  return res.json({ promoCode: withCount });
});

export default router;
