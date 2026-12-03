import { Prisma, type Plan, type Subscription } from "@prisma/client";
import { prisma } from "./prisma";
import { getActivePricingVersion } from "./pricingVersion";
import { getPaymentProvider } from "./payments";
import { createProviderOrderForPayment } from "./paymentService";
import { logAudit } from "./audit";
import { activatePurchasedPlan, addMonths } from "./planPurchaseSettlement";

/**
 * In-app plan purchase: an organizer pays ExhibitTix for a plan.
 *
 * This is the only money ExhibitTix itself collects (ticket and stall money
 * goes to the organizer's own Razorpay account), so it is opened on the
 * PLATFORM gateway account (Payment.paymentAccountId = null).
 *
 * The price is always computed here, on the server, from the plan row and
 * the launch offers. The browser only names the plan. The subscription is
 * switched inside applyPaymentOutcome() once the payment is verified (signed
 * checkout callback or webhook), never because the browser says it paid.
 *
 * Launch offers (decided 2026-12-03):
 * - Founding organizers (the first 50 to buy a plan) get their first Growth
 *   event free, then 50% off Starter and Growth for 24 months.
 * - Growth Annual is INR 99,000 instead of 1,49,000 when bought on or
 *   before 31 March 2027 (India time). It does not stack with the 50%.
 */

export const PURCHASABLE_PLAN_CODES = ["starter", "growth", "growth_annual"] as const;
export type PurchasablePlanCode = (typeof PURCHASABLE_PLAN_CODES)[number];

export const FOUNDING_SLOT_LIMIT = 50;
/** The cap. Tests may lower it outside production to exercise the sold-out path. */
export function foundingSlotLimit(): number {
  const override = Number(process.env.FOUNDING_OFFER_SLOT_LIMIT_FOR_TESTS);
  if (process.env.NODE_ENV !== "production" && Number.isInteger(override) && override >= 0) return override;
  return FOUNDING_SLOT_LIMIT;
}
export const FOUNDING_DISCOUNT_MONTHS = 24;
export const ANNUAL_LAUNCH_PRICE = 99000;
/** 31 March 2027, 23:59:59.999 India time. */
export const ANNUAL_LAUNCH_DEADLINE = new Date("2027-03-31T18:29:59.999Z");

export type OfferCode = "founding_first_growth_free" | "founding_half_price" | "launch_annual";

export class PlanPurchaseError extends Error {
  constructor(
    public readonly code: "PLAN_NOT_PURCHASABLE" | "PLAN_ALREADY_ACTIVE" | "PLAN_NOT_FOUND" | "PAYMENTS_UNAVAILABLE",
    message: string,
    public readonly status = 400
  ) {
    super(message);
  }
}

const PLAN_RANK: Record<string, number> = { free: 0, starter: 1, growth: 2, growth_annual: 3, enterprise: 4 };


const round2 = (n: number) => Math.round(n * 100) / 100;

type Client = typeof prisma | Prisma.TransactionClient;

export interface PlanQuote {
  planId: string;
  code: PurchasablePlanCode;
  name: string;
  billingInterval: string;
  listPrice: number;
  discountAmount: number;
  amount: number;
  currency: string;
  offerCode: OfferCode | null;
  /** Whether this purchase would make the organizer a founding organizer (a slot is still free). */
  claimsFoundingSlot: boolean;
  purchasable: boolean;
  /** Why it can't be bought right now, in plain words. */
  blockedReason: string | null;
}

export interface FoundingStatus {
  isFoundingOrganizer: boolean;
  slotNumber: number | null;
  discountEndsAt: Date | null;
  freeGrowthUsed: boolean;
  slotsLeft: number;
}

async function foundingStatus(client: Client, organizerId: string, now: Date): Promise<FoundingStatus & { row: { discountEndsAt: Date; freeGrowthUsedAt: Date | null } | null }> {
  const [row, claimed] = await Promise.all([
    client.foundingOrganizer.findUnique({ where: { organizerId } }),
    client.foundingOrganizer.count(),
  ]);
  void now;
  return {
    row,
    isFoundingOrganizer: Boolean(row),
    slotNumber: row?.slotNumber ?? null,
    discountEndsAt: row?.discountEndsAt ?? null,
    freeGrowthUsed: Boolean(row?.freeGrowthUsedAt),
    slotsLeft: Math.max(0, foundingSlotLimit() - claimed),
  };
}

function blockedReasonFor(plan: Plan, current: (Subscription & { plan: Plan }) | null, now: Date): string | null {
  if (!current) return null;
  if (current.plan.code === "enterprise" && current.status === "active") return "You are on Enterprise. Contact us to change your plan.";
  const currentlyPaid = current.status === "active" && current.plan.code !== "free" && (!current.currentPeriodEnd || current.currentPeriodEnd > now);
  if (!currentlyPaid) return null;
  if ((PLAN_RANK[current.plan.code] ?? 0) >= (PLAN_RANK[plan.code] ?? 0)) {
    return current.plan.code === plan.code ? `You already have ${plan.name}.` : `You already have ${current.plan.name}, which includes more than ${plan.name}.`;
  }
  return null;
}

/** Prices every purchasable plan for this organizer, including launch offers. Read-only. */
export async function quotePlans(organizerId: string, now = new Date(), client: Client = prisma): Promise<{ quotes: PlanQuote[]; founding: FoundingStatus }> {
  const [plans, current, founding] = await Promise.all([
    client.plan.findMany({ where: { code: { in: [...PURCHASABLE_PLAN_CODES] }, active: true } }),
    client.subscription.findFirst({ where: { organizerId }, include: { plan: true }, orderBy: { createdAt: "desc" } }),
    foundingStatus(client, organizerId, now),
  ]);
  const order = (code: string) => PURCHASABLE_PLAN_CODES.indexOf(code as PurchasablePlanCode);
  plans.sort((a, b) => order(a.code) - order(b.code));

  const foundingEligible = founding.isFoundingOrganizer || founding.slotsLeft > 0;
  const halfPriceActive = founding.row ? founding.row.discountEndsAt > now : founding.slotsLeft > 0;

  const quotes = plans.map((plan): PlanQuote => {
    const listPrice = Number(plan.price);
    let amount = listPrice;
    let offerCode: OfferCode | null = null;

    if (plan.code === "growth_annual") {
      if (now <= ANNUAL_LAUNCH_DEADLINE && ANNUAL_LAUNCH_PRICE < listPrice) {
        amount = ANNUAL_LAUNCH_PRICE;
        offerCode = "launch_annual";
      }
    } else if (foundingEligible) {
      if (plan.code === "growth" && !founding.freeGrowthUsed) {
        amount = 0;
        offerCode = "founding_first_growth_free";
      } else if (halfPriceActive) {
        amount = round2(listPrice / 2);
        offerCode = "founding_half_price";
      }
    }

    const blockedReason = blockedReasonFor(plan, current, now);
    return {
      planId: plan.id,
      code: plan.code as PurchasablePlanCode,
      name: plan.name,
      billingInterval: plan.billingInterval,
      listPrice,
      discountAmount: round2(listPrice - amount),
      amount,
      currency: plan.currency,
      offerCode,
      claimsFoundingSlot: !founding.isFoundingOrganizer && (offerCode === "founding_first_growth_free" || offerCode === "founding_half_price"),
      purchasable: blockedReason === null,
      blockedReason,
    };
  });

  const { row: _row, ...publicFounding } = founding;
  void _row;
  return { quotes, founding: publicFounding };
}

/** Claims a founding slot if one is free. Serialized by a transaction-scoped advisory lock so the cap can't be oversold. */
async function claimFoundingSlot(tx: Prisma.TransactionClient, organizerId: string, now: Date): Promise<boolean> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('exhibittix:founding-organizer-slots'))`;
  const existing = await tx.foundingOrganizer.findUnique({ where: { organizerId } });
  if (existing) return true;
  const top = await tx.foundingOrganizer.aggregate({ _max: { slotNumber: true }, _count: true });
  if (top._count >= foundingSlotLimit()) return false;
  await tx.foundingOrganizer.create({
    data: { organizerId, slotNumber: (top._max.slotNumber ?? 0) + 1, claimedAt: now, discountEndsAt: addMonths(now, FOUNDING_DISCOUNT_MONTHS) },
  });
  return true;
}

export interface StartPurchaseResult {
  purchase: { id: string; status: string; amount: number; listPrice: number; discountAmount: number; offerCode: string | null; planCode: string; planName: string };
  /** Null when nothing is left to pay (the plan is already active). */
  payment: { id: string; amount: string; currency: string; status: string; provider: string | null; providerOrderId: string | null } | null;
  order: { providerOrderId: string; publicKey: string | null; amount: number; currency: string; provider: string | null } | null;
  activated: boolean;
}

function purchaseView(p: { id: string; status: string; amount: Prisma.Decimal; listPrice: Prisma.Decimal; discountAmount: Prisma.Decimal; offerCode: string | null }, plan: Plan) {
  return { id: p.id, status: p.status, amount: Number(p.amount), listPrice: Number(p.listPrice), discountAmount: Number(p.discountAmount), offerCode: p.offerCode, planCode: plan.code, planName: plan.name };
}

/**
 * Starts (or resumes) buying a plan. The price is re-computed inside a
 * transaction that holds the organizer's lock, so two clicks can't open two
 * purchases or both use the free Growth event.
 */
export async function startPlanPurchase(params: { organizerId: string; planCode: PurchasablePlanCode; userId: string }): Promise<StartPurchaseResult> {
  const now = new Date();
  const pricingVersion = await getActivePricingVersion();
  const platformProvider = getPaymentProvider();

  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "organizers" WHERE "id" = ${params.organizerId} FOR UPDATE`;
    const { quotes } = await quotePlans(params.organizerId, now, tx);
    const quote = quotes.find((q) => q.code === params.planCode);
    if (!quote) throw new PlanPurchaseError("PLAN_NOT_FOUND", "That plan is not available to buy.", 404);
    if (!quote.purchasable) throw new PlanPurchaseError("PLAN_ALREADY_ACTIVE", quote.blockedReason ?? "That plan can't be bought right now.", 409);
    const plan = await tx.plan.findUniqueOrThrow({ where: { id: quote.planId } });

    // Resume an open purchase of the same plan at the same price instead of opening a second gateway order.
    const open = await tx.planPurchase.findFirst({
      where: { organizerId: params.organizerId, planId: plan.id, status: "pending", amount: quote.amount, paymentId: { not: null } },
      include: { payment: true },
      orderBy: { createdAt: "desc" },
    });
    if (open?.payment && ["created", "pending"].includes(open.payment.status)) {
      return { kind: "resume" as const, purchase: open, plan, paymentId: open.payment.id };
    }

    let offerCode = quote.offerCode;
    let amount = quote.amount;
    if (quote.claimsFoundingSlot || offerCode === "founding_first_growth_free" || offerCode === "founding_half_price") {
      const isFounding = await claimFoundingSlot(tx, params.organizerId, now);
      if (!isFounding) {
        // The last slot went to someone else between the quote and now: full price.
        offerCode = null;
        amount = quote.listPrice;
      }
    }
    const discountAmount = round2(quote.listPrice - amount);

    if (amount === 0) {
      const purchase = await tx.planPurchase.create({
        data: {
          organizerId: params.organizerId, planId: plan.id, purchasedByUserId: params.userId, status: "pending",
          listPrice: quote.listPrice, discountAmount, amount: 0, currency: plan.currency, offerCode,
        },
      });
      if (offerCode === "founding_first_growth_free") {
        await tx.foundingOrganizer.update({ where: { organizerId: params.organizerId }, data: { freeGrowthUsedAt: now } });
      }
      await activatePurchasedPlan(tx, purchase, now);
      const settled = await tx.planPurchase.findUniqueOrThrow({ where: { id: purchase.id } });
      return { kind: "free" as const, purchase: settled, plan };
    }

    const payment = await tx.payment.create({
      data: {
        amount, baseAmount: amount, currency: plan.currency, provider: platformProvider.name, paymentAccountId: null, status: "created",
        platformFeeAmount: 0, gatewayFeeAmount: 0, taxAmount: 0, discountAmount, organizerAmount: 0, platformRevenueAmount: amount,
        pricingVersionId: pricingVersion.id,
        metadata: { kind: "plan_purchase", planCode: plan.code } as Prisma.InputJsonValue,
      },
    });
    const purchase = await tx.planPurchase.create({
      data: {
        organizerId: params.organizerId, planId: plan.id, purchasedByUserId: params.userId, paymentId: payment.id, status: "pending",
        listPrice: quote.listPrice, discountAmount, amount, currency: plan.currency, offerCode,
      },
    });
    return { kind: "new" as const, purchase, plan, paymentId: payment.id };
  });

  if (outcome.kind === "free") {
    await logAudit({
      actorUserId: params.userId,
      action: "subscription.plan_purchased",
      entityType: "Organizer",
      entityId: params.organizerId,
      metadata: { planPurchaseId: outcome.purchase.id, paymentId: null, planId: outcome.plan.id, offerCode: outcome.purchase.offerCode, amount: 0 },
    });
    return { purchase: purchaseView(outcome.purchase, outcome.plan), payment: null, order: null, activated: true };
  }

  if (outcome.kind === "new") {
    await logAudit({
      actorUserId: params.userId,
      action: "subscription.plan_purchase_started",
      entityType: "Organizer",
      entityId: params.organizerId,
      metadata: { planPurchaseId: outcome.purchase.id, paymentId: outcome.paymentId, planId: outcome.plan.id, offerCode: outcome.purchase.offerCode, amount: Number(outcome.purchase.amount) },
    });
  }

  let opened;
  try {
    opened = await createProviderOrderForPayment({
      paymentId: outcome.paymentId,
      notes: { kind: "plan_purchase", planPurchaseId: outcome.purchase.id, planCode: outcome.plan.code },
    });
  } catch {
    await prisma.planPurchase.updateMany({ where: { id: outcome.purchase.id, status: "pending" }, data: { status: "failed" } });
    throw new PlanPurchaseError("PAYMENTS_UNAVAILABLE", "We couldn't reach the payment gateway. Please try again in a minute.", 502);
  }
  const p = opened.payment;
  return {
    purchase: purchaseView(outcome.purchase, outcome.plan),
    payment: { id: p.id, amount: String(p.amount), currency: p.currency, status: p.status, provider: p.provider, providerOrderId: p.providerOrderId },
    order: opened.order,
    activated: false,
  };
}

/** Recent purchases for the billing page. */
export async function listPlanPurchases(organizerId: string) {
  const rows = await prisma.planPurchase.findMany({
    where: { organizerId },
    include: { plan: { select: { code: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return rows.map((r) => ({
    id: r.id,
    planCode: r.plan.code,
    planName: r.plan.name,
    status: r.status,
    listPrice: Number(r.listPrice),
    discountAmount: Number(r.discountAmount),
    amount: Number(r.amount),
    currency: r.currency,
    offerCode: r.offerCode,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    paidAt: r.paidAt,
    createdAt: r.createdAt,
  }));
}
