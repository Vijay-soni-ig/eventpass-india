import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { DEFAULT_LAUNCH_OFFERS, loadLaunchOffers } from "../lib/planPurchase";
import { AI_PLAN_CAPS } from "../lib/ai/planCaps";
import { planAllowsExhibitions } from "../lib/entitlementService";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";

/**
 * Platform admin: the subscription plan catalogue (price, limits, on/off).
 * Mounted under /api/platform (requireAuth + requirePlatformAdmin come from the parent).
 *
 * Plans are never created or deleted here: bootstrap code depends on the
 * Free and Starter rows. Past purchases keep the price they were sold at
 * (PlanPurchase.listPrice), so editing a price only affects new purchases.
 */
const router = Router();

/** These plans are what every new organizer is started on; turning them off would break sign-up. */
const REQUIRED_ACTIVE = new Set(["plan-free", "plan-starter"]);

const view = (p: {
  id: string; code: string; name: string; description: string | null; billingInterval: string; price: unknown; currency: string;
  active: boolean; eventLimit: number | null; visitorLimit: number | null; exhibitorLimit: number | null; stallLimit: number | null;
  teamMemberLimit: number | null; attendeePerEventLimit: number | null; updatedAt: Date; features: unknown;
  websiteTagline: string | null; websitePoints: string[]; websiteSupport: string | null; recommended: boolean;
}, subscribers: number) => ({ ...p, price: Number(p.price), subscriberCount: subscribers, alwaysOn: REQUIRED_ACTIVE.has(p.id), aiHelp: AI_PLAN_CAPS[p.id] ?? null, exhibitions: planAllowsExhibitions(p as Parameters<typeof planAllowsExhibitions>[0]) });

// -------- Launch offers --------

async function launchOffersView() {
  const [offers, claimed] = await Promise.all([loadLaunchOffers(), prisma.foundingOrganizer.count()]);
  return { ...offers, annualLaunchDeadline: offers.annualLaunchDeadline.toISOString(), foundingClaimed: claimed };
}

router.get("/launch-offers", async (_req, res) => {
  res.json({ offers: await launchOffersView() });
});

const launchOffersSchema = z
  .object({
    foundingEnabled: z.boolean(),
    foundingSlotLimit: z.number().int().min(0).max(10_000),
    foundingDiscountPercent: z.number().int().min(1).max(90),
    foundingDiscountMonths: z.number().int().min(1).max(60),
    firstGrowthFree: z.boolean(),
    annualLaunchPrice: z.number().min(0).max(100_000_000).nullable(),
    annualLaunchDeadline: z.string().datetime(),
  })
  .partial();

router.patch("/launch-offers", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = launchOffersSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "No changes provided" });

  const previous = await launchOffersView();
  const { annualLaunchDeadline, ...rest } = parsed.data;
  const data = { ...rest, ...(annualLaunchDeadline ? { annualLaunchDeadline: new Date(annualLaunchDeadline) } : {}), updatedByUserId: req.user!.id };
  await prisma.launchOfferSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", annualLaunchDeadline: DEFAULT_LAUNCH_OFFERS.annualLaunchDeadline, ...data } });
  const next = await launchOffersView();

  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.launch_offers_updated",
    entityType: "LaunchOfferSettings",
    entityId: "singleton",
    metadata: { changed: Object.keys(parsed.data), previous, next },
  });
  res.json({ offers: next });
});

// -------- Add-on pack rates --------

const rateView = (r: { id: string; planCode: string; kind: string; packSize: number; price: unknown; maxTotal: number | null; maxPacks: number | null }) =>
  ({ id: r.id, planCode: r.planCode, kind: r.kind, packSize: r.packSize, price: Number(r.price), maxTotal: r.maxTotal, maxPacks: r.maxPacks });

router.get("/add-on-rates", async (_req, res) => {
  const rates = await prisma.addOnRate.findMany({ orderBy: [{ planCode: "asc" }, { kind: "asc" }] });
  res.json({ rates: rates.map(rateView) });
});

const ratePatchSchema = z
  .object({
    packSize: z.number().int().min(1).max(1_000_000),
    price: z.number().min(0).max(100_000_000),
    maxTotal: z.number().int().min(1).max(10_000_000).nullable(),
    maxPacks: z.number().int().min(1).max(1000).nullable(),
  })
  .partial();

router.patch("/add-on-rates/:id", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = ratePatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "No changes provided" });
  const existing = await prisma.addOnRate.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Add-on rate not found" });

  const rate = await prisma.addOnRate.update({ where: { id: existing.id }, data: { ...parsed.data, updatedByUserId: req.user!.id } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.add_on_rate_updated",
    entityType: "AddOnRate",
    entityId: rate.id,
    metadata: { planCode: rate.planCode, kind: rate.kind, changed: Object.keys(parsed.data), previous: rateView(existing), next: rateView(rate) },
  });
  res.json({ rate: rateView(rate) });
});

router.get("/", async (_req, res) => {
  const [plans, counts] = await Promise.all([
    prisma.plan.findMany({ orderBy: [{ active: "desc" }, { price: "asc" }] }),
    prisma.subscription.groupBy({ by: ["planId"], where: { status: { in: ["active", "trialing"] } }, _count: { _all: true } }),
  ]);
  const byPlan = new Map(counts.map((c) => [c.planId, c._count._all]));
  res.json({ plans: plans.map((p) => view(p, byPlan.get(p.id) ?? 0)) });
});

const limit = z.number().int().min(0).max(10_000_000).nullable();

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).nullable(),
    price: z.number().min(0).max(100_000_000),
    active: z.boolean(),
    eventLimit: limit,
    visitorLimit: limit,
    exhibitorLimit: limit,
    stallLimit: limit,
    teamMemberLimit: limit,
    attendeePerEventLimit: limit,
    websiteTagline: z.string().trim().min(1).max(80),
    websitePoints: z.array(z.string().trim().min(1).max(80)).max(6),
    websiteSupport: z.string().trim().min(1).max(60),
    recommended: z.boolean(),
  })
  .partial();

router.patch("/:id", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "No changes provided" });

  const existing = await prisma.plan.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Plan not found" });
  if (parsed.data.active === false && REQUIRED_ACTIVE.has(existing.id)) {
    return res.status(409).json({ error: `${existing.name} is what new organizers start on, so it can't be switched off.` });
  }

  const plan = await prisma.$transaction(async (tx) => {
    if (parsed.data.recommended) {
      // One recommendation among the plans with stalls and one among those without: a new one takes over.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('exhibittix:recommended-plan'))`;
      const others = await tx.plan.findMany({ where: { recommended: true, id: { not: existing.id } } });
      const ids = others.filter((p) => planAllowsExhibitions(p) === planAllowsExhibitions(existing)).map((p) => p.id);
      if (ids.length > 0) await tx.plan.updateMany({ where: { id: { in: ids } }, data: { recommended: false } });
    }
    return tx.plan.update({ where: { id: existing.id }, data: parsed.data });
  });
  const subscribers = await prisma.subscription.count({ where: { planId: plan.id, status: { in: ["active", "trialing"] } } });

  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.plan_updated",
    entityType: "Plan",
    entityId: plan.id,
    metadata: { code: plan.code, changed: Object.keys(parsed.data), previous: existing, next: plan },
  });
  res.json({ plan: view(plan, subscribers) });
});

export default router;
