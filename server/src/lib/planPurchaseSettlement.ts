import type { Prisma } from "@prisma/client";

/**
 * Settling a plan purchase: switching the organizer's subscription once the
 * money is verified. Kept apart from planPurchase.ts so paymentService.ts
 * can call it without an import cycle.
 */

/** Every purchase covers 12 months: one event within a year for per-event plans, the year itself for Growth Annual. */
export const PURCHASE_PERIOD_MONTHS = 12;

export function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

/** Switches the organizer's current subscription to the bought plan. Runs inside the caller's transaction. */
export async function activatePurchasedPlan(tx: Prisma.TransactionClient, purchase: { id: string; organizerId: string; planId: string }, now: Date) {
  const periodEnd = addMonths(now, PURCHASE_PERIOD_MONTHS);
  const current = await tx.subscription.findFirst({ where: { organizerId: purchase.organizerId }, orderBy: { createdAt: "desc" } });
  const previous = current ? { planId: current.planId, status: current.status } : null;
  const subscription = current
    ? await tx.subscription.update({
        where: { id: current.id },
        data: { planId: purchase.planId, status: "active", currentPeriodStart: now, currentPeriodEnd: periodEnd, trialEndsAt: null },
      })
    : await tx.subscription.create({
        data: { organizerId: purchase.organizerId, planId: purchase.planId, status: "active", currentPeriodStart: now, currentPeriodEnd: periodEnd },
      });
  await tx.planPurchase.update({ where: { id: purchase.id }, data: { status: "paid", paidAt: now, periodStart: now, periodEnd } });
  return { subscription, previous, periodEnd };
}

/**
 * Called from applyPaymentOutcome() inside its transaction, with the payment
 * row already locked. Settles the purchase and, when paid, switches the plan.
 */
export async function applyPlanPurchaseOutcome(
  tx: Prisma.TransactionClient,
  purchase: { id: string; organizerId: string; planId: string; status: string; purchasedByUserId: string; offerCode: string | null },
  outcome: "paid" | "failed" | "cancelled" | "refunded",
  paymentId: string
) {
  if (purchase.status !== "pending") return;
  const now = new Date();
  if (outcome === "paid") {
    const { previous, periodEnd } = await activatePurchasedPlan(tx, purchase, now);
    await tx.auditLog.create({
      data: {
        actorUserId: purchase.purchasedByUserId,
        action: "subscription.plan_purchased",
        entityType: "Organizer",
        entityId: purchase.organizerId,
        metadata: { planPurchaseId: purchase.id, paymentId, planId: purchase.planId, offerCode: purchase.offerCode, previousPlanId: previous?.planId ?? null, previousStatus: previous?.status ?? null, periodEnd: periodEnd.toISOString() },
      },
    });
  } else if (outcome === "failed" || outcome === "cancelled") {
    await tx.planPurchase.update({ where: { id: purchase.id }, data: { status: outcome } });
  }
}

