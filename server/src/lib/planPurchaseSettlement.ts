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

/** INR credit the referrer earns when a referred organizer pays for its first plan. */
export const REFERRAL_REWARD_AMOUNT = 5000;

/**
 * Referral bookkeeping once a purchase is settled as paid: credits reserved
 * for it are redeemed, and if the buyer was referred and actually paid money
 * (not a free or fully-credited purchase), its referrer earns one credit.
 * The unique referredOrganizerId makes the reward once per referred organizer.
 */
export async function settleReferralsOnPaid(tx: Prisma.TransactionClient, purchase: { id: string; organizerId: string; purchasedByUserId: string }, cashPaid: number, now: Date) {
  await tx.referralCredit.updateMany({ where: { reservedForPurchaseId: purchase.id, status: "reserved" }, data: { status: "redeemed", redeemedAt: now } });
  if (cashPaid <= 0) return;
  const buyer = await tx.organizer.findUnique({ where: { id: purchase.organizerId }, select: { referredByOrganizerId: true } });
  if (!buyer?.referredByOrganizerId) return;
  const created = await tx.referralCredit.createMany({
    data: [{ referrerOrganizerId: buyer.referredByOrganizerId, referredOrganizerId: purchase.organizerId, earnedFromPurchaseId: purchase.id, amount: REFERRAL_REWARD_AMOUNT }],
    skipDuplicates: true,
  });
  if (created.count === 1) {
    await tx.auditLog.create({
      data: {
        actorUserId: purchase.purchasedByUserId,
        action: "referral.credit_earned",
        entityType: "Organizer",
        entityId: buyer.referredByOrganizerId,
        metadata: { referredOrganizerId: purchase.organizerId, planPurchaseId: purchase.id, amount: REFERRAL_REWARD_AMOUNT },
      },
    });
  }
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
  purchase: { id: string; organizerId: string; planId: string; status: string; purchasedByUserId: string; offerCode: string | null; amount: Prisma.Decimal | number },
  outcome: "paid" | "failed" | "cancelled" | "refunded",
  paymentId: string
) {
  if (purchase.status !== "pending") return;
  const now = new Date();
  if (outcome === "paid") {
    const { previous, periodEnd } = await activatePurchasedPlan(tx, purchase, now);
    await settleReferralsOnPaid(tx, purchase, Number(purchase.amount), now);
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
    // Credits held for this purchase go back to the organizer.
    await tx.referralCredit.updateMany({ where: { reservedForPurchaseId: purchase.id, status: "reserved" }, data: { status: "available", reservedForPurchaseId: null } });
  }
}


/**
 * Called from finalizeRefundSuccess() inside its transaction (payment row
 * already locked) once a payment is FULLY refunded. If the payment bought a
 * plan, the purchase is marked refunded and its effects are undone:
 *  - referral credits spent on it go back to the buyer,
 *  - a referral credit it earned for someone else is revoked if still unused,
 *  - the subscription drops back to the buyer's other live paid purchase, or
 *    to Free, but only if it is still on the refunded plan (an admin may
 *    have moved it since; that choice is left alone).
 * Idempotent: a purchase that is not "paid" is left untouched.
 */
export async function applyPlanPurchaseRefund(tx: Prisma.TransactionClient, paymentId: string, actorUserId: string | null, now = new Date()) {
  const found = await tx.planPurchase.findUnique({ where: { paymentId }, select: { id: true, organizerId: true } });
  if (!found) return null;
  // Same lock startPlanPurchase() takes, so a refund and a new purchase for
  // one organizer never interleave their credit and subscription changes.
  await tx.$queryRaw`SELECT "id" FROM "organizers" WHERE "id" = ${found.organizerId} FOR UPDATE`;
  const purchase = await tx.planPurchase.findUniqueOrThrow({ where: { id: found.id } });
  if (purchase.status !== "paid") return null;

  await tx.planPurchase.update({ where: { id: purchase.id }, data: { status: "refunded", refundedAt: now } });

  const creditsReturned = await tx.referralCredit.updateMany({
    where: { reservedForPurchaseId: purchase.id, status: { in: ["reserved", "redeemed"] } },
    data: { status: "available", reservedForPurchaseId: null, redeemedAt: null },
  });

  const earned = await tx.referralCredit.findUnique({ where: { earnedFromPurchaseId: purchase.id } });
  let earnedCredit: "none" | "revoked" | "already_used" = "none";
  if (earned) {
    const revoked = await tx.referralCredit.updateMany({ where: { id: earned.id, status: "available" }, data: { status: "revoked" } });
    earnedCredit = revoked.count === 1 ? "revoked" : "already_used";
  }

  const current = await tx.subscription.findFirst({ where: { organizerId: purchase.organizerId }, orderBy: { createdAt: "desc" } });
  let subscriptionChange: { fromPlanId: string; toPlanId: string } | null = null;
  if (current && current.planId === purchase.planId) {
    const other = await tx.planPurchase.findFirst({
      where: { organizerId: purchase.organizerId, status: "paid", id: { not: purchase.id }, periodEnd: { gt: now } },
      orderBy: { paidAt: "desc" },
    });
    if (other) {
      if (other.planId !== current.planId || other.periodEnd?.getTime() !== current.currentPeriodEnd?.getTime()) {
        await tx.subscription.update({
          where: { id: current.id },
          data: { planId: other.planId, status: "active", currentPeriodStart: other.periodStart ?? now, currentPeriodEnd: other.periodEnd, trialEndsAt: null },
        });
        subscriptionChange = { fromPlanId: current.planId, toPlanId: other.planId };
      }
    } else {
      const free = await tx.plan.findUnique({ where: { id: "plan-free" } });
      if (!free) throw new Error('No "plan-free" Plan row found. Run migration 20261203220000_launch_plan_catalogue.');
      await tx.subscription.update({
        where: { id: current.id },
        data: { planId: free.id, status: "active", currentPeriodStart: now, currentPeriodEnd: null, trialEndsAt: null },
      });
      subscriptionChange = { fromPlanId: current.planId, toPlanId: free.id };
    }
  }

  await tx.auditLog.create({
    data: {
      actorUserId,
      action: "subscription.plan_purchase_refunded",
      entityType: "Organizer",
      entityId: purchase.organizerId,
      metadata: {
        planPurchaseId: purchase.id,
        paymentId,
        planId: purchase.planId,
        amount: Number(purchase.amount),
        referralCreditsReturned: creditsReturned.count,
        earnedReferralCredit: earnedCredit,
        subscriptionChange,
      },
    },
  });
  return { purchaseId: purchase.id, subscriptionChange, earnedCredit, creditsReturned: creditsReturned.count };
}
