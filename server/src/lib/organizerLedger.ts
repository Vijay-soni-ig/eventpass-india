import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * The organizer ledger for managed payments (docs/product/MANAGED_PAYMENTS_PLAN.md).
 *
 * When the platform collects a payment for an organizer, it owes that organizer their share. Every change to
 * that debt is one append-only row in `organizer_ledger_entries`; a balance is always the sum of rows and is
 * never stored, so it cannot drift. Each business fact (a payment, a refund, a payout) has one idempotency
 * key, so replayed webhooks and double clicks cannot post twice.
 */

type Db = Prisma.TransactionClient | PrismaClient;

export class LedgerError extends Error {
  constructor(
    public readonly code:
      | "MANAGED_PAYMENTS_OFF"
      | "NOT_MANAGED"
      | "NO_PAYOUT_ACCOUNT"
      | "ORGANIZER_NOT_VERIFIED"
      | "ORGANIZER_SUSPENDED"
      | "BANK_NOT_VERIFIED"
      | "BELOW_MINIMUM"
      | "INSUFFICIENT_BALANCE"
      | "INVALID_AMOUNT"
      | "PAYOUT_NOT_FOUND"
      | "PAYOUT_NOT_OPEN"
      | "RAIL_OFF"
      | "RAIL_REFUSED"
      | "RAIL_UNSURE",
    message: string,
  ) {
    super(message);
    this.name = "LedgerError";
  }
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlatformPayoutSettings {
  managedPaymentsEnabled: boolean;
  payoutHoldDays: number;
  minimumPayoutAmount: number;
}

export async function getPayoutSettings(db: Db = prisma): Promise<PlatformPayoutSettings> {
  const row = await db.platformSettings.findUnique({
    where: { id: "singleton" },
    select: { managedPaymentsEnabled: true, payoutHoldDays: true, minimumPayoutAmount: true },
  });
  return {
    managedPaymentsEnabled: row?.managedPaymentsEnabled ?? false,
    payoutHoldDays: row?.payoutHoldDays ?? 3,
    minimumPayoutAmount: Number(row?.minimumPayoutAmount ?? 500),
  };
}

/** True when this organizer's new paid orders should be collected by the platform. */
export async function isManagedCollection(organizerId: string, db: Db = prisma): Promise<boolean> {
  const [settings, organizer] = await Promise.all([
    getPayoutSettings(db),
    db.organizer.findUnique({ where: { id: organizerId }, select: { paymentCollectionMode: true } }),
  ]);
  return settings.managedPaymentsEnabled && organizer?.paymentCollectionMode === "PLATFORM_MANAGED";
}

/**
 * Days Razorpay needs to settle a card or UPI payment into our bank account (T+2, plus a day of margin for
 * weekends and holidays). Money is not paid out before it has actually reached us. Override with
 * PAYOUT_SETTLEMENT_DAYS; tests set it to 0.
 */
export function settlementDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.PAYOUT_SETTLEMENT_DAYS);
  return env.PAYOUT_SETTLEMENT_DAYS !== undefined && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 3;
}

/**
 * The day an event's money can first be paid out: its last day plus the hold, and never before the payment
 * has settled to us (`settlementLagDays` after the sale, which is `now` when the sale is posted).
 */
export function releaseDate(eventDate: Date | null | undefined, holdDays: number, now: Date = new Date(), settlementLagDays: number = settlementDays()): Date {
  const base = eventDate && eventDate.getTime() > now.getTime() ? eventDate : now;
  // Dates are stored as whole days, so the event is over at the end of that day.
  const endOfEventDay = eventDate && eventDate.getTime() > now.getTime() ? new Date(base.getTime() + DAY_MS) : base;
  const afterHold = new Date(endOfEventDay.getTime() + holdDays * DAY_MS);
  const settled = new Date(now.getTime() + settlementLagDays * DAY_MS);
  return afterHold.getTime() >= settled.getTime() ? afterHold : settled;
}

/** The event (or exhibition) this payment was for, as the date it ends: the end date, else the start date. */
async function eventEndFor(db: Db, paymentId: string): Promise<{ date: Date | null; eventId: string | null }> {
  const order = await db.eventTicketOrder.findUnique({
    where: { paymentId },
    select: { eventId: true, event: { select: { startDate: true, endDate: true } } },
  });
  if (order) return { date: order.event.endDate ?? order.event.startDate ?? null, eventId: order.eventId };
  const stall = await db.stallBooking.findUnique({
    where: { paymentId },
    select: { exhibition: { select: { eventId: true, startDate: true, endDate: true } } },
  });
  if (stall) return { date: stall.exhibition.endDate ?? stall.exhibition.startDate ?? null, eventId: stall.exhibition.eventId ?? null };
  return { date: null, eventId: null };
}

/**
 * Credits the organizer with their share of a payment the platform collected for them. Call inside the
 * transaction that marks the payment paid. Does nothing for payments that were not collected on an
 * organizer's behalf, and is safe to call twice.
 */
export async function postSaleCredit(db: Db, paymentId: string): Promise<void> {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, collectedForOrganizerId: true, organizerAmount: true, currency: true },
  });
  if (!payment?.collectedForOrganizerId) return;
  const amount = round2(Number(payment.organizerAmount));
  if (amount <= 0) return;
  const settings = await getPayoutSettings(db);
  const { date, eventId } = await eventEndFor(db, payment.id);
  await db.organizerLedgerEntry.upsert({
    where: { idempotencyKey: `sale:${payment.id}` },
    update: {},
    create: {
      organizerId: payment.collectedForOrganizerId,
      type: "SALE",
      amount,
      currency: payment.currency,
      availableAt: releaseDate(date, settings.payoutHoldDays),
      paymentId: payment.id,
      eventId,
      idempotencyKey: `sale:${payment.id}`,
    },
  });
}

/**
 * Takes the organizer's share of a successful refund back out of what the platform owes them. The share is
 * proportional to the refund; the last refund takes whatever is left so the total always matches exactly.
 * A refund before the sale is released stays inside the pending amount; after release it reduces what is
 * available (and can make the balance negative if it was already paid out).
 */
export async function postRefundDebit(db: Db, refundId: string): Promise<void> {
  const refund = await db.refund.findUnique({
    where: { id: refundId },
    select: { id: true, amount: true, paymentId: true, payment: { select: { id: true, amount: true, collectedForOrganizerId: true, organizerAmount: true, currency: true } } },
  });
  const payment = refund?.payment;
  if (!refund || !payment?.collectedForOrganizerId) return;
  const sale = await db.organizerLedgerEntry.findUnique({ where: { idempotencyKey: `sale:${payment.id}` } });
  if (!sale) return; // nothing was ever credited for this payment

  const share = Number(payment.organizerAmount);
  const total = Number(payment.amount);
  const already = await db.organizerLedgerEntry.aggregate({
    // A lost dispute already took its part of the share, exactly as postDisputeLossDebit counts refunds.
    where: { paymentId: payment.id, type: { in: ["REFUND", "ADJUSTMENT"] }, amount: { lt: 0 }, NOT: { idempotencyKey: `refund:${refund.id}` } },
    _sum: { amount: true },
  });
  const debitedSoFar = -Number(already._sum.amount ?? 0);
  const refundedAfter = await db.refund.aggregate({
    where: { paymentId: payment.id, status: "SUCCEEDED" },
    _sum: { amount: true },
  });
  const fullyRefunded = Number(refundedAfter._sum.amount ?? 0) >= total - 0.005;
  const proportional = total > 0 ? round2((share * Number(refund.amount)) / total) : 0;
  const debit = Math.max(0, Math.min(fullyRefunded ? round2(share - debitedSoFar) : proportional, round2(share - debitedSoFar)));
  if (debit <= 0) return;

  const now = new Date();
  await db.organizerLedgerEntry.upsert({
    where: { idempotencyKey: `refund:${refund.id}` },
    update: {},
    create: {
      organizerId: payment.collectedForOrganizerId,
      type: "REFUND",
      amount: -debit,
      currency: payment.currency,
      availableAt: sale.availableAt.getTime() > now.getTime() ? sale.availableAt : now,
      paymentId: payment.id,
      refundId: refund.id,
      eventId: sale.eventId,
      idempotencyKey: `refund:${refund.id}`,
    },
  });
}

/** Refunds of money that arrived too late to be a sale (see paymentWebhooks.ts). Not the organizer's doing. */
const LATE_PAYMENT_REFUND = "late-payment-compensation:";

/**
 * Razorpay keeps its payment fee when a payment is refunded, so the buyer gets everything back and that fee is a real
 * cost. The organizer whose sale it was bears it, whoever paid the fee at checkout, on its own ledger line. A part
 * refund takes the same part of the fee; all refunds of a payment together never take more than its fee.
 */
export async function postRefundFee(db: Db, refundId: string): Promise<void> {
  const refund = await db.refund.findUnique({
    where: { id: refundId },
    select: { id: true, amount: true, idempotencyKey: true, payment: { select: { id: true, amount: true, status: true, gatewayFeeAmount: true, collectedForOrganizerId: true, currency: true } } },
  });
  const payment = refund?.payment;
  if (!refund || !payment?.collectedForOrganizerId || refund.idempotencyKey.startsWith(LATE_PAYMENT_REFUND)) return;
  const fee = Number(payment.gatewayFeeAmount);
  const total = Number(payment.amount);
  if (fee <= 0 || total <= 0) return;
  const sale = await db.organizerLedgerEntry.findUnique({ where: { idempotencyKey: `sale:${payment.id}` } });
  if (!sale) return;

  const already = await db.organizerLedgerEntry.aggregate({
    where: { paymentId: payment.id, type: "REFUND_FEE", NOT: { idempotencyKey: `refund-fee:${refund.id}` } },
    _sum: { amount: true },
  });
  const left = round2(fee + Number(already._sum.amount ?? 0));
  // The last refund takes what is left, so the parts always add up to the fee exactly.
  const charge = payment.status === "refunded" ? left : Math.min(left, round2((fee * Number(refund.amount)) / total));
  if (charge <= 0) return;

  const now = new Date();
  await db.organizerLedgerEntry.upsert({
    where: { idempotencyKey: `refund-fee:${refund.id}` },
    update: {},
    create: {
      organizerId: payment.collectedForOrganizerId,
      type: "REFUND_FEE",
      amount: -charge,
      currency: payment.currency,
      availableAt: sale.availableAt.getTime() > now.getTime() ? sale.availableAt : now,
      paymentId: payment.id,
      refundId: refund.id,
      eventId: sale.eventId,
      note: "Payment fee not returned by Razorpay",
      idempotencyKey: `refund-fee:${refund.id}`,
    },
  });
}

/**
 * A lost card dispute: the bank has taken the money back from the platform, so the organizer's share of the
 * disputed amount comes out of what we owe them. Same proportional rule as a refund, capped so refunds and
 * disputes together never take more than the organizer's share of the payment. Safe to call twice.
 */
export async function postDisputeLossDebit(db: Db, disputeId: string): Promise<void> {
  const dispute = await db.paymentDispute.findUnique({
    where: { id: disputeId },
    select: { id: true, status: true, amount: true, payment: { select: { id: true, amount: true, collectedForOrganizerId: true, organizerAmount: true, currency: true } } },
  });
  const payment = dispute?.payment;
  if (!dispute || dispute.status !== "LOST" || !payment?.collectedForOrganizerId) return;
  const sale = await db.organizerLedgerEntry.findUnique({ where: { idempotencyKey: `sale:${payment.id}` } });
  if (!sale) return;

  const share = Number(payment.organizerAmount);
  const total = Number(payment.amount);
  const disputed = dispute.amount === null || dispute.amount === undefined ? total : Math.min(Number(dispute.amount), total);
  const already = await db.organizerLedgerEntry.aggregate({
    where: { paymentId: payment.id, type: { in: ["REFUND", "ADJUSTMENT"] }, amount: { lt: 0 }, NOT: { idempotencyKey: `dispute-lost:${dispute.id}` } },
    _sum: { amount: true },
  });
  const takenSoFar = -Number(already._sum.amount ?? 0);
  const proportional = total > 0 ? round2((share * disputed) / total) : 0;
  const debit = Math.max(0, Math.min(proportional, round2(share - takenSoFar)));
  if (debit <= 0) return;

  const now = new Date();
  await db.organizerLedgerEntry.upsert({
    where: { idempotencyKey: `dispute-lost:${dispute.id}` },
    update: {},
    create: {
      organizerId: payment.collectedForOrganizerId,
      type: "ADJUSTMENT",
      amount: -debit,
      currency: payment.currency,
      availableAt: sale.availableAt.getTime() > now.getTime() ? sale.availableAt : now,
      paymentId: payment.id,
      eventId: sale.eventId,
      note: "Card dispute lost",
      idempotencyKey: `dispute-lost:${dispute.id}`,
    },
  });
}

export interface OrganizerBalance {
  /** Can be paid out now. */
  available: number;
  /** Earned but still inside the hold period; the next release date is in `nextReleaseAt`. */
  pending: number;
  nextReleaseAt: Date | null;
  /** Total already paid out (a positive number). */
  paidOut: number;
  /** Requested and waiting for the platform to pay. */
  requested: number;
  /** The organizer's share of card disputes that are still open. Kept back from `available` until they are decided. */
  disputeHold: number;
}

interface BalanceHold {
  /** Released by date, but the event has since been moved to a later day (its release waits for the new date). */
  upcoming: number;
  /** The organizer's share of open disputes, on money that would otherwise be payable now. */
  disputed: number;
  nextReleaseAt: Date | null;
}

/**
 * Money whose release date has passed but that must still wait, per organizer. Ledger rows are never edited, so an
 * event that is postponed after tickets were sold is caught here, from the event's current dates.
 */
async function balanceHolds(db: Db, now: Date, organizerIds?: string[]): Promise<Map<string, BalanceHold>> {
  const { payoutHoldDays } = await getPayoutSettings(db);
  const waitMs = (1 + payoutHoldDays) * DAY_MS;
  // An event whose last day is after this is not over, or its hold has not passed yet.
  const cutoff = new Date(now.getTime() - waitMs);
  const holds = new Map<string, BalanceHold>();
  const holdFor = (organizerId: string) => {
    const hold = holds.get(organizerId) ?? { upcoming: 0, disputed: 0, nextReleaseAt: null };
    holds.set(organizerId, hold);
    return hold;
  };

  const events = await db.event.findMany({
    where: {
      ...(organizerIds ? { organizerId: { in: organizerIds } } : {}),
      // Whole days in the database, so one day wider here and exact below.
      OR: [{ endDate: { gte: new Date(cutoff.getTime() - DAY_MS) } }, { endDate: null, startDate: { gte: new Date(cutoff.getTime() - DAY_MS) } }],
    },
    select: { id: true, startDate: true, endDate: true },
  });
  const lastDay = new Map(events.map((event) => [event.id, (event.endDate ?? event.startDate)!] as const).filter(([, day]) => day > cutoff));
  const waiting = await db.organizerLedgerEntry.groupBy({
    by: ["organizerId", "eventId"],
    where: { ...(organizerIds ? { organizerId: { in: organizerIds } } : {}), eventId: { in: [...lastDay.keys()] }, availableAt: { lte: now } },
    _sum: { amount: true },
  });
  for (const row of waiting) {
    const amount = Number(row._sum.amount ?? 0);
    if (amount <= 0) continue;
    const hold = holdFor(row.organizerId);
    hold.upcoming += amount;
    const releasesAt = new Date(lastDay.get(row.eventId!)!.getTime() + waitMs);
    if (!hold.nextReleaseAt || releasesAt < hold.nextReleaseAt) hold.nextReleaseAt = releasesAt;
  }

  const disputes = await db.paymentDispute.findMany({
    where: { status: { in: ["OPEN", "UNDER_REVIEW"] }, payment: { collectedForOrganizerId: organizerIds ? { in: organizerIds } : { not: null } } },
    select: { amount: true, paymentId: true, payment: { select: { amount: true, organizerAmount: true, collectedForOrganizerId: true } } },
  });
  const entries = await db.organizerLedgerEntry.findMany({
    where: { paymentId: { in: disputes.map((dispute) => dispute.paymentId) } },
    select: { paymentId: true, type: true, amount: true, availableAt: true, eventId: true },
  });
  const disputedShare = new Map<string, number>();
  for (const dispute of disputes) {
    const total = Number(dispute.payment.amount);
    if (total <= 0) continue;
    const disputed = dispute.amount === null ? total : Math.min(Number(dispute.amount), total);
    disputedShare.set(dispute.paymentId, (disputedShare.get(dispute.paymentId) ?? 0) + (Number(dispute.payment.organizerAmount) * disputed) / total);
  }
  for (const [paymentId, share] of disputedShare) {
    const own = entries.filter((entry) => entry.paymentId === paymentId);
    const sale = own.find((entry) => entry.type === "SALE");
    // Not credited, or not payable yet: there is nothing in the available balance to hold.
    if (!sale || sale.availableAt > now || (sale.eventId && lastDay.has(sale.eventId))) continue;
    // Refunds and lost disputes already took their part.
    const left = own.filter((entry) => entry.type !== "REFUND_FEE").reduce((sum, entry) => sum + Number(entry.amount), 0);
    const amount = Math.min(share, left);
    if (amount > 0) holdFor(disputes.find((dispute) => dispute.paymentId === paymentId)!.payment.collectedForOrganizerId!).disputed += amount;
  }
  return holds;
}

/** What each organizer can be paid now and what is still held, for several organizers at once (all of them by default). */
export async function getBalancesByOrganizer(db: Db = prisma, now: Date = new Date(), organizerIds?: string[]) {
  const scope = organizerIds ? { organizerId: { in: organizerIds } } : {};
  const [released, waiting, holds] = await Promise.all([
    db.organizerLedgerEntry.groupBy({ by: ["organizerId"], where: { ...scope, availableAt: { lte: now } }, _sum: { amount: true } }),
    db.organizerLedgerEntry.groupBy({ by: ["organizerId"], where: { ...scope, availableAt: { gt: now } }, _sum: { amount: true } }),
    balanceHolds(db, now, organizerIds),
  ]);
  const releasedOf = new Map(released.map((row) => [row.organizerId, Number(row._sum.amount ?? 0)]));
  const waitingOf = new Map(waiting.map((row) => [row.organizerId, Number(row._sum.amount ?? 0)]));
  return new Map([...new Set([...releasedOf.keys(), ...waitingOf.keys()])].map((id) => {
    const hold = holds.get(id);
    return [id, {
      available: round2((releasedOf.get(id) ?? 0) - (hold?.upcoming ?? 0) - (hold?.disputed ?? 0)),
      pending: round2((waitingOf.get(id) ?? 0) + (hold?.upcoming ?? 0)),
      disputeHold: round2(hold?.disputed ?? 0),
      heldReleaseAt: hold?.nextReleaseAt ?? null,
    }] as const;
  }));
}

export async function getOrganizerBalance(organizerId: string, db: Db = prisma, now: Date = new Date()): Promise<OrganizerBalance> {
  const [balances, nextRelease, paidRow, requestedRow] = await Promise.all([
    getBalancesByOrganizer(db, now, [organizerId]),
    db.organizerLedgerEntry.findFirst({ where: { organizerId, availableAt: { gt: now }, amount: { gt: 0 } }, orderBy: { availableAt: "asc" }, select: { availableAt: true } }),
    db.organizerPayout.aggregate({ where: { organizerId, status: "PAID" }, _sum: { amount: true } }),
    db.organizerPayout.aggregate({ where: { organizerId, status: { in: ["REQUESTED", "PROCESSING"] } }, _sum: { amount: true } }),
  ]);
  const balance = balances.get(organizerId);
  const releases = [nextRelease?.availableAt, balance?.heldReleaseAt].filter((date): date is Date => Boolean(date));
  return {
    available: balance?.available ?? 0,
    pending: balance?.pending ?? 0,
    nextReleaseAt: releases.length > 0 ? new Date(Math.min(...releases.map((date) => date.getTime()))) : null,
    paidOut: round2(Number(paidRow._sum.amount ?? 0)),
    requested: round2(Number(requestedRow._sum.amount ?? 0)),
    disputeHold: balance?.disputeHold ?? 0,
  };
}

export type PayoutHoldReason = "SUSPENDED" | "NOT_VERIFIED" | "BALANCE_TAKEN";

/**
 * Why a waiting request must not be paid right now, for the organizers that have a reason. A request already took its
 * amount out of the balance, so a balance below zero means a refund or dispute has since taken money it was counting on.
 */
export async function payoutHoldReasons(organizerIds: string[], db: Db = prisma): Promise<Map<string, PayoutHoldReason>> {
  const ids = [...new Set(organizerIds)];
  const [organizers, balances] = await Promise.all([
    db.organizer.findMany({ where: { id: { in: ids } }, select: { id: true, suspended: true, kycStatus: true } }),
    getBalancesByOrganizer(db, new Date(), ids),
  ]);
  const reasons = new Map<string, PayoutHoldReason>();
  for (const { id, suspended, kycStatus } of organizers) {
    if (suspended) reasons.set(id, "SUSPENDED");
    else if (kycStatus !== "verified") reasons.set(id, "NOT_VERIFIED");
    else if ((balances.get(id)?.available ?? 0) < -0.005) reasons.set(id, "BALANCE_TAKEN");
  }
  return reasons;
}

/** Stops a transfer that is about to leave when the organizer can no longer be paid it. */
export async function assertPayable(db: Db, organizerId: string) {
  const reason = (await payoutHoldReasons([organizerId], db)).get(organizerId);
  if (reason === "SUSPENDED") throw new LedgerError("ORGANIZER_SUSPENDED", "This organizer account is suspended, so payouts are paused.");
  if (reason === "NOT_VERIFIED") throw new LedgerError("ORGANIZER_NOT_VERIFIED", "This organizer is not verified any more, so payouts are paused.");
  if (reason === "BALANCE_TAKEN") throw new LedgerError("INSUFFICIENT_BALANCE", "A refund or card dispute has taken part of this money since it was requested. Decline this request; the organizer can ask again for what is left.");
}

/** A payout as an organizer may see it: never the stored account number. */
export function publicPayout<T extends { amount: Prisma.Decimal | number; accountNumberEncrypted?: unknown }>(payout: T) {
  const { accountNumberEncrypted: _hidden, ...rest } = payout;
  return { ...rest, amount: Number(payout.amount) };
}

export function maskedDestination(account: { accountHolderName: string; accountNumberLast4: string; ifsc: string; bankName: string | null }) {
  return {
    accountHolderName: account.accountHolderName,
    accountNumberMasked: `XXXXXX${account.accountNumberLast4}`,
    ifsc: account.ifsc,
    bankName: account.bankName,
  };
}

/**
 * The organizer asks to be paid `amount` of their available balance. The debit is written at once, so the same
 * money cannot be requested twice; the organizer row is locked so two quick requests cannot both pass the check.
 */
export async function requestPayout(params: { organizerId: string; userId: string | null; amount: number; automatic?: boolean }) {
  const amount = round2(params.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new LedgerError("INVALID_AMOUNT", "Enter an amount greater than zero.");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "organizers" WHERE "id" = ${params.organizerId} FOR UPDATE`;
    const settings = await getPayoutSettings(tx);
    if (!settings.managedPaymentsEnabled) throw new LedgerError("MANAGED_PAYMENTS_OFF", "Payouts are not switched on.");
    const organizer = await tx.organizer.findUnique({ where: { id: params.organizerId }, select: { paymentCollectionMode: true, kycStatus: true, suspended: true, payoutAccount: true } });
    if (organizer?.suspended) throw new LedgerError("ORGANIZER_SUSPENDED", "This organizer account is suspended, so payouts are paused.");
    // Going back to their own gateway only affects new sales: what we already owe them can still be paid out.
    const owed = organizer?.paymentCollectionMode === "PLATFORM_MANAGED" || (await tx.organizerLedgerEntry.findFirst({ where: { organizerId: params.organizerId }, select: { id: true } }));
    if (!organizer || !owed) throw new LedgerError("NOT_MANAGED", "This organizer is not set up for payouts.");
    if (!organizer.payoutAccount) throw new LedgerError("NO_PAYOUT_ACCOUNT", "Add your bank account before requesting a payout.");
    // Money only leaves to a known organizer and a bank account an admin has matched to their KYC details.
    if (organizer.kycStatus !== "verified") throw new LedgerError("ORGANIZER_NOT_VERIFIED", "Your organizer details are being verified by ExhibitTix. Payouts open once that is done.");
    if (!organizer.payoutAccount.verifiedAt) throw new LedgerError("BANK_NOT_VERIFIED", "ExhibitTix is checking your bank account. You can request a payout once it is confirmed.");
    if (amount < settings.minimumPayoutAmount) {
      throw new LedgerError("BELOW_MINIMUM", `The smallest payout is ₹${settings.minimumPayoutAmount}.`);
    }
    const balance = await getOrganizerBalance(params.organizerId, tx);
    if (amount > balance.available + 0.005) throw new LedgerError("INSUFFICIENT_BALANCE", "That is more than your available balance.");

    const payout = await tx.organizerPayout.create({
      data: {
        organizerId: params.organizerId,
        amount,
        status: "REQUESTED",
        destination: maskedDestination(organizer.payoutAccount),
        accountNumberEncrypted: organizer.payoutAccount.accountNumberEncrypted,
        requestedByUserId: params.userId,
        automatic: params.automatic ?? false,
      },
    });
    await tx.organizerLedgerEntry.create({
      data: {
        organizerId: params.organizerId,
        type: "PAYOUT",
        amount: -amount,
        availableAt: new Date(),
        payoutId: payout.id,
        idempotencyKey: `payout:${payout.id}`,
      },
    });
    return payout;
  });
}

async function openPayoutForUpdate(tx: Prisma.TransactionClient, payoutId: string) {
  await tx.$queryRaw`SELECT "id" FROM "organizer_payouts" WHERE "id" = ${payoutId} FOR UPDATE`;
  const payout = await tx.organizerPayout.findUnique({ where: { id: payoutId } });
  if (!payout) throw new LedgerError("PAYOUT_NOT_FOUND", "Payout not found.");
  if (payout.status !== "REQUESTED") throw new LedgerError("PAYOUT_NOT_OPEN", "This payout has already been handled.");
  return payout;
}

/** Money does not leave to a suspended organizer, however the payout was requested. */
export async function assertOrganizerNotSuspended(db: Db, organizerId: string) {
  const row = await db.organizer.findUnique({ where: { id: organizerId }, select: { suspended: true } });
  if (row?.suspended) throw new LedgerError("ORGANIZER_SUSPENDED", "This organizer account is suspended, so payouts are paused.");
}

/** The platform has made the bank transfer. */
export async function markPayoutPaid(params: { payoutId: string; adminUserId: string; bankReference: string }) {
  const reference = params.bankReference.trim();
  if (!reference) throw new LedgerError("INVALID_AMOUNT", "Enter the bank reference for this transfer.");
  return prisma.$transaction(async (tx) => {
    const open = await openPayoutForUpdate(tx, params.payoutId);
    await assertOrganizerNotSuspended(tx, open.organizerId);
    return tx.organizerPayout.update({
      where: { id: params.payoutId },
      data: { status: "PAID", processedByUserId: params.adminUserId, processedAt: new Date(), bankReference: reference },
    });
  });
}

async function closePayoutAndReturnMoney(params: { payoutId: string; userId: string; status: "REJECTED" | "CANCELLED"; reason: string | null; organizerId?: string }) {
  return prisma.$transaction(async (tx) => {
    const payout = await openPayoutForUpdate(tx, params.payoutId);
    if (params.organizerId && payout.organizerId !== params.organizerId) throw new LedgerError("PAYOUT_NOT_FOUND", "Payout not found.");
    // The bank transfer may already have been made: returning the money now would let it be paid twice.
    if (params.status === "CANCELLED" && payout.bankDetailsSharedAt) throw new LedgerError("PAYOUT_NOT_OPEN", "ExhibitTix has started paying this request, so it can no longer be cancelled.");
    const updated = await tx.organizerPayout.update({
      where: { id: payout.id },
      data: { status: params.status, processedByUserId: params.userId, processedAt: new Date(), rejectionReason: params.reason },
    });
    await tx.organizerLedgerEntry.create({
      data: {
        organizerId: payout.organizerId,
        type: "PAYOUT_REVERSAL",
        amount: payout.amount,
        availableAt: new Date(),
        payoutId: payout.id,
        note: params.status === "REJECTED" ? "Payout rejected" : "Payout cancelled",
        idempotencyKey: `payout-reversal:${payout.id}`,
      },
    });
    return updated;
  });
}

/**
 * An admin is taking the full bank details of these waiting requests to pay them by hand. Marks them first, so the
 * organizer cannot cancel (and ask again for) money that is on its way out.
 */
export async function markBankDetailsShared(payoutIds: string[]): Promise<void> {
  await prisma.organizerPayout.updateMany({ where: { id: { in: payoutIds }, status: "REQUESTED", bankDetailsSharedAt: null }, data: { bankDetailsSharedAt: new Date() } });
}

/** The platform declines the request; the money goes back to the organizer's available balance. */
export function rejectPayout(params: { payoutId: string; adminUserId: string; reason: string }) {
  return closePayoutAndReturnMoney({ payoutId: params.payoutId, userId: params.adminUserId, status: "REJECTED", reason: params.reason.trim() || null });
}

/** The organizer takes back a request that has not been paid yet. */
export function cancelPayout(params: { payoutId: string; organizerId: string; userId: string }) {
  return closePayoutAndReturnMoney({ payoutId: params.payoutId, userId: params.userId, status: "CANCELLED", reason: null, organizerId: params.organizerId });
}

const WEEK_MS = 7 * DAY_MS;

export interface AutoPayoutRunResult {
  created: number;
  skipped: number;
  failed: number;
}

/**
 * Weekly payouts. For each organizer who switched it on, ask for the whole available balance, at most once a week
 * and only when it reaches the minimum. The admin still pays the transfer; this only creates the requests, so the
 * platform has one ready list instead of waiting for each organizer to ask. Safe to run as often as you like.
 */
export async function runAutoPayouts(now: Date = new Date()): Promise<AutoPayoutRunResult> {
  const result: AutoPayoutRunResult = { created: 0, skipped: 0, failed: 0 };
  const settings = await getPayoutSettings();
  if (!settings.managedPaymentsEnabled) return result;
  const organizers = await prisma.organizer.findMany({
    where: { autoPayoutEnabled: true, paymentCollectionMode: "PLATFORM_MANAGED", payoutAccount: { isNot: null } },
    select: { id: true },
  });
  for (const { id } of organizers) {
    try {
      const recent = await prisma.organizerPayout.findFirst({
        where: { organizerId: id, OR: [{ status: { in: ["REQUESTED", "PROCESSING"] } }, { automatic: true, requestedAt: { gt: new Date(now.getTime() - WEEK_MS) } }] },
        select: { id: true },
      });
      if (recent) { result.skipped++; continue; }
      const balance = await getOrganizerBalance(id, prisma, now);
      if (balance.available < settings.minimumPayoutAmount) { result.skipped++; continue; }
      await requestPayout({ organizerId: id, userId: null, amount: balance.available, automatic: true });
      result.created++;
    } catch (error) {
      if (error instanceof LedgerError) result.skipped++;
      else { result.failed++; console.error("Auto payout failed for organizer", id, error); }
    }
  }
  return result;
}
