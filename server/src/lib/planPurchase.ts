import { Prisma, type Plan, type Subscription } from "@prisma/client";
import { prisma } from "./prisma";
import { getActivePricingVersion } from "./pricingVersion";
import { getPaymentProvider } from "./payments";
import { createProviderOrderForPayment } from "./paymentService";
import { logAudit } from "./audit";
import { activatePurchasedPlan, addMonths, REFERRAL_REWARD_AMOUNT, RENEWABLE_PLAN_CODES, RENEWAL_WINDOW_DAYS, settleReferralsOnPaid } from "./planPurchaseSettlement";
import crypto from "crypto";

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
 * Pricing v2 (2026-12-13): the 50% also covers Basic. The Events plans
 * (monthly/yearly, for organizers who run many smaller events) have no
 * launch discount and are renewed by buying them again.
 */

export const PURCHASABLE_PLAN_CODES = ["events_monthly", "events_yearly", "basic", "starter", "growth", "growth_annual"] as const;
export type PurchasablePlanCode = (typeof PURCHASABLE_PLAN_CODES)[number];

/** The offers as first decided (2026-12-03). Used when the settings row is missing; the live values are LaunchOfferSettings. */
export const DEFAULT_LAUNCH_OFFERS = {
  foundingEnabled: true,
  foundingSlotLimit: 50,
  foundingDiscountPercent: 50,
  foundingDiscountMonths: 24,
  firstGrowthFree: true,
  annualLaunchPrice: 99000 as number | null,
  /** 31 March 2027, 23:59:59.999 India time. */
  annualLaunchDeadline: new Date("2027-03-31T18:29:59.999Z"),
};
export type LaunchOffers = typeof DEFAULT_LAUNCH_OFFERS;

/** The launch offers in force now: the admin-edited row, or the defaults. Tests may lower the slot cap outside production to exercise the sold-out path. */
export async function loadLaunchOffers(client: Client = prisma): Promise<LaunchOffers> {
  const row = await client.launchOfferSettings.findUnique({ where: { id: "singleton" } });
  const offers: LaunchOffers = row
    ? {
        foundingEnabled: row.foundingEnabled,
        foundingSlotLimit: row.foundingSlotLimit,
        foundingDiscountPercent: row.foundingDiscountPercent,
        foundingDiscountMonths: row.foundingDiscountMonths,
        firstGrowthFree: row.firstGrowthFree,
        annualLaunchPrice: row.annualLaunchPrice === null ? null : Number(row.annualLaunchPrice),
        annualLaunchDeadline: row.annualLaunchDeadline,
      }
    : { ...DEFAULT_LAUNCH_OFFERS };
  const override = Number(process.env.FOUNDING_OFFER_SLOT_LIMIT_FOR_TESTS);
  if (process.env.NODE_ENV !== "production" && Number.isInteger(override) && override >= 0) offers.foundingSlotLimit = override;
  return offers;
}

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

/** Higher includes more. A paid plan blocks buying one ranked the same or lower until it ends. */
const PLAN_RANK: Record<string, number> = { free: 0, events_monthly: 1, events_yearly: 2, basic: 3, starter: 4, growth: 5, growth_annual: 6, enterprise: 7 };
/** Plans the founding organizers' 50% applies to. */
const FOUNDING_HALF_PRICE_CODES = new Set(["basic", "starter", "growth"]);


const round2 = (n: number) => Math.round(n * 100) / 100;

/** Days after buying an add-on in which its price counts toward a plan upgrade. */
export const ADD_ON_UPGRADE_CREDIT_DAYS = 14;

/** Paid add-ons bought in the last 14 days and not yet credited: their price comes off the next plan bought. */
async function addOnUpgradeCredits(client: Client, organizerId: string, now: Date): Promise<{ ids: string[]; total: number }> {
  const rows = await client.addOnPurchase.findMany({
    where: { organizerId, status: "paid", creditedToPlanPurchaseId: null, paidAt: { gt: new Date(now.getTime() - ADD_ON_UPGRADE_CREDIT_DAYS * 86_400_000) } },
    select: { id: true, amount: true },
  });
  return { ids: rows.map((r) => r.id), total: round2(rows.reduce((sum, r) => sum + Number(r.amount), 0)) };
}

/** Uses whole credits, oldest first, while the price still covers a full credit. A credit is never partly spent. */
export function pickCredits<T extends { amount: Prisma.Decimal | number }>(credits: T[], price: number): { used: T[]; total: number } {
  const used: T[] = [];
  let remaining = price;
  for (const credit of credits) {
    const value = Number(credit.amount);
    if (value <= 0 || value > remaining) continue;
    used.push(credit);
    remaining = round2(remaining - value);
  }
  return { used, total: round2(price - remaining) };
}

type Client = typeof prisma | Prisma.TransactionClient;

export interface PlanQuote {
  planId: string;
  code: PurchasablePlanCode;
  name: string;
  billingInterval: string;
  listPrice: number;
  /** Offer discount only. */
  discountAmount: number;
  /** Price after the offer and any add-on upgrade credit, before referral credits. */
  offerPrice: number;
  /** Add-ons bought in the last 14 days, credited toward this plan (part of discountAmount). */
  addOnCreditAmount: number;
  /** Referral credits that would be used on this purchase. */
  referralCreditAmount: number;
  /** What the organizer pays: offerPrice minus referral credits. */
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

async function foundingStatus(client: Client, organizerId: string, now: Date, offers: LaunchOffers): Promise<FoundingStatus & { row: { discountEndsAt: Date; freeGrowthUsedAt: Date | null } | null }> {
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
    slotsLeft: offers.foundingEnabled ? Math.max(0, offers.foundingSlotLimit - claimed) : 0,
  };
}

function blockedReasonFor(plan: Plan, current: (Subscription & { plan: Plan }) | null, now: Date): string | null {
  if (!current) return null;
  if (current.plan.code === "enterprise" && current.status === "active") return "You are on Enterprise. Contact us to change your plan.";
  const currentlyPaid = current.status === "active" && current.plan.code !== "free" && (!current.currentPeriodEnd || current.currentPeriodEnd > now);
  if (!currentlyPaid) return null;
  if (current.plan.code === plan.code && RENEWABLE_PLAN_CODES.has(plan.code)) {
    // Renewal opens a week before the period ends; the new period follows on from it.
    const opensAt = current.currentPeriodEnd ? new Date(current.currentPeriodEnd.getTime() - RENEWAL_WINDOW_DAYS * 86_400_000) : now;
    return now >= opensAt ? null : `You already have ${plan.name}. You can renew it from ${opensAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}.`;
  }
  if ((PLAN_RANK[current.plan.code] ?? 0) >= (PLAN_RANK[plan.code] ?? 0)) {
    return current.plan.code === plan.code ? `You already have ${plan.name}.` : `You already have ${current.plan.name}, which includes more than ${plan.name}.`;
  }
  return null;
}

/** Prices every purchasable plan for this organizer, including launch offers. Read-only. */
export async function quotePlans(organizerId: string, now = new Date(), client: Client = prisma): Promise<{ quotes: PlanQuote[]; founding: FoundingStatus }> {
  const offers = await loadLaunchOffers(client);
  const [plans, current, founding, credits, addOnCredit] = await Promise.all([
    client.plan.findMany({ where: { code: { in: [...PURCHASABLE_PLAN_CODES] }, active: true } }),
    client.subscription.findFirst({ where: { organizerId }, include: { plan: true }, orderBy: { createdAt: "desc" } }),
    foundingStatus(client, organizerId, now, offers),
    client.referralCredit.findMany({ where: { referrerOrganizerId: organizerId, status: "available" }, orderBy: { createdAt: "asc" } }),
    addOnUpgradeCredits(client, organizerId, now),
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
      if (offers.annualLaunchPrice !== null && now <= offers.annualLaunchDeadline && offers.annualLaunchPrice < listPrice) {
        amount = offers.annualLaunchPrice;
        offerCode = "launch_annual";
      }
    } else if (foundingEligible && FOUNDING_HALF_PRICE_CODES.has(plan.code)) {
      if (plan.code === "growth" && offers.firstGrowthFree && !founding.freeGrowthUsed) {
        amount = 0;
        offerCode = "founding_first_growth_free";
      } else if (halfPriceActive) {
        amount = round2((listPrice * (100 - offers.foundingDiscountPercent)) / 100);
        offerCode = "founding_half_price";
      }
    }

    const blockedReason = blockedReasonFor(plan, current, now);
    // What was paid for add-ons in the last 14 days counts toward the new plan.
    const addOnCreditAmount = round2(Math.min(addOnCredit.total, amount));
    amount = round2(amount - addOnCreditAmount);
    const { total: referralCreditAmount } = pickCredits(credits, amount);
    return {
      planId: plan.id,
      code: plan.code as PurchasablePlanCode,
      name: plan.name,
      billingInterval: plan.billingInterval,
      listPrice,
      discountAmount: round2(listPrice - amount),
      offerPrice: amount,
      addOnCreditAmount,
      referralCreditAmount,
      amount: round2(amount - referralCreditAmount),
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
  const offers = await loadLaunchOffers(tx);
  if (!offers.foundingEnabled || top._count >= offers.foundingSlotLimit) return false;
  await tx.foundingOrganizer.create({
    data: { organizerId, slotNumber: (top._max.slotNumber ?? 0) + 1, claimedAt: now, discountEndsAt: addMonths(now, offers.foundingDiscountMonths) },
  });
  return true;
}

export interface StartPurchaseResult {
  purchase: { id: string; status: string; amount: number; listPrice: number; discountAmount: number; referralCreditAmount: number; offerCode: string | null; planCode: string; planName: string };
  /** Null when nothing is left to pay (the plan is already active). */
  payment: { id: string; amount: string; currency: string; status: string; provider: string | null; providerOrderId: string | null } | null;
  order: { providerOrderId: string; publicKey: string | null; amount: number; currency: string; provider: string | null } | null;
  activated: boolean;
}

function purchaseView(p: { id: string; status: string; amount: Prisma.Decimal; listPrice: Prisma.Decimal; discountAmount: Prisma.Decimal; referralCreditAmount: Prisma.Decimal; offerCode: string | null }, plan: Plan) {
  return { id: p.id, status: p.status, amount: Number(p.amount), listPrice: Number(p.listPrice), discountAmount: Number(p.discountAmount), referralCreditAmount: Number(p.referralCreditAmount), offerCode: p.offerCode, planCode: plan.code, planName: plan.name };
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
      where: { organizerId: params.organizerId, planId: plan.id, status: "pending", paymentId: { not: null } },
      include: { payment: true },
      orderBy: { createdAt: "desc" },
    });
    const openOfferPrice = open ? round2(Number(open.amount) + Number(open.referralCreditAmount)) : null;
    if (open?.payment && openOfferPrice === quote.offerPrice && ["created", "pending"].includes(open.payment.status)) {
      return { kind: "resume" as const, purchase: open, plan, paymentId: open.payment.id };
    }

    let offerCode = quote.offerCode;
    let offerPrice = quote.offerPrice;
    if (quote.claimsFoundingSlot || offerCode === "founding_first_growth_free" || offerCode === "founding_half_price") {
      const isFounding = await claimFoundingSlot(tx, params.organizerId, now);
      if (!isFounding) {
        // The last slot went to someone else between the quote and now: full price.
        offerCode = null;
        offerPrice = quote.listPrice;
      }
    }
    const discountAmount = round2(quote.listPrice - offerPrice);
    // Referral credits: the organizer row lock above serializes every purchase that could spend them.
    const available = await tx.referralCredit.findMany({ where: { referrerOrganizerId: params.organizerId, status: "available" }, orderBy: { createdAt: "asc" } });
    const credits = pickCredits(available, offerPrice);
    const amount = round2(offerPrice - credits.total);
    const reserveCredits = async (purchaseId: string) => {
      if (quote.addOnCreditAmount > 0) {
        const addOnCredit = await addOnUpgradeCredits(tx, params.organizerId, now);
        await tx.addOnPurchase.updateMany({ where: { id: { in: addOnCredit.ids }, creditedToPlanPurchaseId: null }, data: { creditedToPlanPurchaseId: purchaseId } });
      }
      if (credits.used.length === 0) return;
      const reserved = await tx.referralCredit.updateMany({
        where: { id: { in: credits.used.map((c) => c.id) }, status: "available" },
        data: { status: "reserved", reservedForPurchaseId: purchaseId },
      });
      if (reserved.count !== credits.used.length) throw new Error("REFERRAL_CREDIT_CHANGED");
    };

    if (amount === 0) {
      const purchase = await tx.planPurchase.create({
        data: {
          organizerId: params.organizerId, planId: plan.id, purchasedByUserId: params.userId, status: "pending",
          listPrice: quote.listPrice, discountAmount, referralCreditAmount: credits.total, amount: 0, currency: plan.currency, offerCode,
        },
      });
      await reserveCredits(purchase.id);
      if (offerCode === "founding_first_growth_free") {
        await tx.foundingOrganizer.update({ where: { organizerId: params.organizerId }, data: { freeGrowthUsedAt: now } });
      }
      await activatePurchasedPlan(tx, purchase, now);
      await settleReferralsOnPaid(tx, purchase, 0, now);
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
        listPrice: quote.listPrice, discountAmount, referralCreditAmount: credits.total, amount, currency: plan.currency, offerCode,
      },
    });
    await reserveCredits(purchase.id);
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
    await prisma.$transaction([
      prisma.planPurchase.updateMany({ where: { id: outcome.purchase.id, status: "pending" }, data: { status: "failed" } }),
      prisma.referralCredit.updateMany({ where: { reservedForPurchaseId: outcome.purchase.id, status: "reserved" }, data: { status: "available", reservedForPurchaseId: null } }),
    ]);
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
    referralCreditAmount: Number(r.referralCreditAmount),
    amount: Number(r.amount),
    currency: r.currency,
    offerCode: r.offerCode,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    paidAt: r.paidAt,
    createdAt: r.createdAt,
  }));
}

// ---------- Referrals ----------

export class ReferralError extends Error {
  constructor(public readonly code: "REFERRAL_CODE_INVALID" | "REFERRAL_SELF" | "REFERRAL_ALREADY_SET" | "REFERRAL_TOO_LATE", message: string, public readonly status = 400) {
    super(message);
  }
}

const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I

function newReferralCode(): string {
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => REFERRAL_ALPHABET[b % REFERRAL_ALPHABET.length]).join("");
}

export function normalizeReferralCode(input: string): string {
  return input.trim().toUpperCase().replace(/[\s-]/g, "");
}

/** The organizer's own shareable code, created the first time it is needed. */
export async function ensureReferralCode(organizerId: string): Promise<string> {
  const existing = await prisma.organizer.findUnique({ where: { id: organizerId }, select: { referralCode: true } });
  if (existing?.referralCode) return existing.referralCode;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newReferralCode();
    try {
      const updated = await prisma.organizer.updateMany({ where: { id: organizerId, referralCode: null }, data: { referralCode: code } });
      if (updated.count === 1) return code;
      const now = await prisma.organizer.findUnique({ where: { id: organizerId }, select: { referralCode: true } });
      if (now?.referralCode) return now.referralCode;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue; // code collision: try another
      throw err;
    }
  }
  throw new Error("Could not create a referral code");
}

export async function referralSummary(organizerId: string) {
  const code = await ensureReferralCode(organizerId);
  const [organizer, credits, referredCount] = await Promise.all([
    prisma.organizer.findUnique({ where: { id: organizerId }, select: { referredAt: true, referredBy: { select: { name: true } } } }),
    prisma.referralCredit.groupBy({ by: ["status"], where: { referrerOrganizerId: organizerId }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.organizer.count({ where: { referredByOrganizerId: organizerId } }),
  ]);
  const sum = (status: string) => Number(credits.find((c) => c.status === status)?._sum.amount ?? 0);
  const hasPaidPurchase = (await prisma.planPurchase.count({ where: { organizerId, status: "paid", amount: { gt: 0 } } })) > 0;
  return {
    code,
    rewardAmount: REFERRAL_REWARD_AMOUNT,
    referredBy: organizer?.referredBy?.name ?? null,
    canEnterCode: !organizer?.referredBy && !hasPaidPurchase,
    organizersReferred: referredCount,
    creditsAvailable: sum("available"),
    creditsReserved: sum("reserved"),
    creditsRedeemed: sum("redeemed"),
  };
}

/**
 * Records that this organizer was referred by the owner of `rawCode`. Only
 * once, never its own code, never a code from an organizer it referred, and
 * only before its first paid plan (so a reward can't be added afterwards).
 */
export async function applyReferralCode(params: { organizerId: string; rawCode: string; userId: string }) {
  const code = normalizeReferralCode(params.rawCode);
  if (!/^[A-Z0-9]{6,16}$/.test(code)) throw new ReferralError("REFERRAL_CODE_INVALID", "That referral code isn't valid.");
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "organizers" WHERE "id" = ${params.organizerId} FOR UPDATE`;
    const self = await tx.organizer.findUniqueOrThrow({ where: { id: params.organizerId }, select: { id: true, referredByOrganizerId: true } });
    if (self.referredByOrganizerId) throw new ReferralError("REFERRAL_ALREADY_SET", "A referral code is already applied to this account.", 409);
    const paid = await tx.planPurchase.count({ where: { organizerId: params.organizerId, status: "paid", amount: { gt: 0 } } });
    if (paid > 0) throw new ReferralError("REFERRAL_TOO_LATE", "Referral codes can only be added before your first paid plan.", 409);
    const referrer = await tx.organizer.findUnique({ where: { referralCode: code }, select: { id: true, name: true, referredByOrganizerId: true } });
    if (!referrer) throw new ReferralError("REFERRAL_CODE_INVALID", "That referral code isn't valid.", 404);
    if (referrer.id === params.organizerId) throw new ReferralError("REFERRAL_SELF", "You can't use your own referral code.");
    if (referrer.referredByOrganizerId === params.organizerId) throw new ReferralError("REFERRAL_SELF", "You can't use the code of an organizer you referred.");
    await tx.organizer.update({ where: { id: params.organizerId }, data: { referredByOrganizerId: referrer.id, referredAt: new Date() } });
    return referrer;
  });
  await logAudit({
    actorUserId: params.userId,
    action: "referral.code_applied",
    entityType: "Organizer",
    entityId: params.organizerId,
    metadata: { referrerOrganizerId: result.id },
  });
  return { referredBy: result.name };
}
