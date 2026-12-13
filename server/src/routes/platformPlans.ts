import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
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
  teamMemberLimit: number | null; attendeePerEventLimit: number | null; updatedAt: Date;
}, subscribers: number) => ({ ...p, price: Number(p.price), subscriberCount: subscribers });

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

  const plan = await prisma.plan.update({ where: { id: existing.id }, data: parsed.data });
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
