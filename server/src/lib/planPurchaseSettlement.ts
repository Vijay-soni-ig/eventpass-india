import type { Prisma } from "@prisma/client";

/**
 * Settling a plan purchase: switching the organizer's subscription once the
 * money is verified. Kept apart from planPurchase.ts so paymentService.ts
 * can call it without an import cycle.
 */

/** A purchase covers 12 months: one event within a year for per-event plans, the year itself for yearly plans. */
export const PURCHASE_PERIOD_MONTHS = 12;

/** Months one purchase of a plan covers: 1 for a monthly plan, otherwise 12. */
export function purchasePeriodMonths(billingInterval: string): number {
  return billingInterval === "monthly" ? 1 : PURCHASE_PERIOD_MONTHS;
}

/** Plans that are renewed by buying them again: the new period follows on from the current one. */
export const RENEWABLE_PLAN_CODES = new Set(["events_monthly", "events_yearly"]);
/** How early, before its period ends, a renewable plan can be bought again. */
export const RENEWAL_WINDOW_DAYS = 7;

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
export async function activatePurchasedPlan(tx: Prisma.TransactionClient, purchase: { id: string; organizerId: string; planId: string; eventLimitOverride?: number | null }, now: Date) {
  const plan = await tx.plan.findUniqueOrThrow({ where: { id: purchase.planId }, select: { billingInterval: true } });
  const current = await tx.subscription.findFirst({ where: { organizerId: purchase.organizerId }, orderBy: { createdAt: "desc" } });
  const previous = current ? { planId: current.planId, status: current.status } : null;
  // Renewing the same plan before it ends adds the new period after the current one, so no paid day is lost.
  const renewsFrom =
    current && current.planId === purchase.planId && current.status === "active" && current.currentPeriodEnd && current.currentPeriodEnd > now
      ? current.currentPeriodEnd
      : now;
  const periodEnd = addMonths(renewsFrom, purchasePeriodMonths(plan.billingInterval));
  const periodStart = renewsFrom === now ? now : (current?.currentPeriodStart ?? now);
  const subscription = current
    ? await tx.subscription.update({
        where: { id: current.id },
        data: { planId: purchase.planId, status: "active", currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, trialEndsAt: null, eventLimitOverride: purchase.eventLimitOverride ?? null },
      })
    : await tx.subscription.create({
        data: { organizerId: purchase.organizerId, planId: purchase.planId, status: "active", currentPeriodStart: now, currentPeriodEnd: periodEnd, eventLimitOverride: purchase.eventLimitOverride ?? null },
      });
  await tx.planPurchase.update({ where: { id: purchase.id }, data: { status: "paid", paidAt: now, periodStart: renewsFrom, periodEnd } });
  return { subscription, previous, periodEnd };
}

/**
 * Called from applyPaymentOutcome() inside its transaction, with the payment
 * row already locked. Settles the purchase and, when paid, switches the plan.
 */
export async function applyPlanPurchaseOutcome(
  tx: Prisma.TransactionClient,
  purchase: { id: string; organizerId: string; planId: string; status: string; purchasedByUserId: string; offerCode: string | null; amount: Prisma.Decimal | number; eventLimitOverride?: number | null },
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
    // So does an add-on upgrade credit it was going to use.
    await tx.addOnPurchase.updateMany({ where: { creditedToPlanPurchaseId: purchase.id }, data: { creditedToPlanPurchaseId: null } });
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
    subscriptionChange = await fallBackToLivePlan(tx, current, purchase.id, now);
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

export const FREE_PLAN_ID = "plan-free";

/**
 * Moves a subscription to the organizer's newest other paid purchase that is
 * still running, or to Free when there is none. Shared by refunds and by the
 * end of a paid period. Returns the change, or null when nothing changed.
 */
async function fallBackToLivePlan(
  tx: Prisma.TransactionClient,
  current: { id: string; organizerId: string; planId: string; currentPeriodEnd: Date | null },
  excludePurchaseId: string | null,
  now: Date,
): Promise<{ fromPlanId: string; toPlanId: string } | null> {
  const other = await tx.planPurchase.findFirst({
    where: { organizerId: current.organizerId, status: "paid", periodEnd: { gt: now }, ...(excludePurchaseId ? { id: { not: excludePurchaseId } } : {}) },
    orderBy: { paidAt: "desc" },
  });
  if (other) {
    if (other.planId === current.planId && other.periodEnd?.getTime() === current.currentPeriodEnd?.getTime()) return null;
    await tx.subscription.update({
      where: { id: current.id },
      data: { planId: other.planId, status: "active", currentPeriodStart: other.periodStart ?? now, currentPeriodEnd: other.periodEnd, trialEndsAt: null, eventLimitOverride: other.eventLimitOverride },
    });
    return { fromPlanId: current.planId, toPlanId: other.planId };
  }
  const free = await tx.plan.findUnique({ where: { id: FREE_PLAN_ID } });
  if (!free) throw new Error('No "plan-free" Plan row found. Run migration 20261203220000_launch_plan_catalogue.');
  await tx.subscription.update({
    where: { id: current.id },
    data: { planId: free.id, status: "active", currentPeriodStart: now, currentPeriodEnd: null, trialEndsAt: null, eventLimitOverride: null },
  });
  return { fromPlanId: current.planId, toPlanId: free.id };
}

/**
 * True when an active paid subscription has run past its period end. Plans
 * with no end date (Free, or an admin activation without one) never lapse;
 * trials have their own trialEndsAt rule.
 */
export function isPaidPeriodOver(subscription: { status: string; planId: string; currentPeriodEnd: Date | null }, now = new Date()): boolean {
  return subscription.status === "active" && subscription.planId !== FREE_PLAN_ID && subscription.currentPeriodEnd !== null && subscription.currentPeriodEnd <= now;
}

/**
 * Ends one organizer's paid period if it is over: the subscription moves to
 * another paid purchase that is still running, or back to Free. Locks the
 * organizer row like purchases and refunds do, then re-checks, so it is safe
 * to run alongside a purchase, a refund or another sweep. Idempotent.
 */
export async function endLapsedPlan(tx: Prisma.TransactionClient, organizerId: string, now = new Date()) {
  await tx.$queryRaw`SELECT "id" FROM "organizers" WHERE "id" = ${organizerId} FOR UPDATE`;
  const current = await tx.subscription.findFirst({ where: { organizerId }, orderBy: { createdAt: "desc" } });
  if (!current || !isPaidPeriodOver(current, now)) return null;
  const change = await fallBackToLivePlan(tx, current, null, now);
  if (!change) return null;
  await tx.auditLog.create({
    data: {
      actorUserId: null,
      action: "subscription.period_ended",
      entityType: "Organizer",
      entityId: organizerId,
      metadata: { subscriptionId: current.id, ...change, periodEnd: current.currentPeriodEnd!.toISOString() },
    },
  });
  return change;
}
