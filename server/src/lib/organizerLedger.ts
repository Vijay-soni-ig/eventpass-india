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
    where: { paymentId: payment.id, type: "REFUND", NOT: { idempotencyKey: `refund:${refund.id}` } },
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

/** Their share of every open or under-review dispute on payments we collected for them. */
async function openDisputeHold(organizerId: string, db: Db): Promise<number> {
  const disputes = await db.paymentDispute.findMany({
    where: { status: { in: ["OPEN", "UNDER_REVIEW"] }, payment: { collectedForOrganizerId: organizerId } },
    select: { amount: true, payment: { select: { amount: true, organizerAmount: true } } },
  });
  let hold = 0;
  for (const dispute of disputes) {
    const total = Number(dispute.payment.amount);
    if (total <= 0) continue;
    const disputed = dispute.amount === null ? total : Math.min(Number(dispute.amount), total);
    hold += (Number(dispute.payment.organizerAmount) * disputed) / total;
  }
  return round2(hold);
}

export async function getOrganizerBalance(organizerId: string, db: Db = prisma, now: Date = new Date()): Promise<OrganizerBalance> {
  const [availableRow, pendingRow, nextRelease, paidRow, requestedRow, disputeHold] = await Promise.all([
    db.organizerLedgerEntry.aggregate({ where: { organizerId, availableAt: { lte: now } }, _sum: { amount: true } }),
    db.organizerLedgerEntry.aggregate({ where: { organizerId, availableAt: { gt: now } }, _sum: { amount: true } }),
    db.organizerLedgerEntry.findFirst({ where: { organizerId, availableAt: { gt: now }, amount: { gt: 0 } }, orderBy: { availableAt: "asc" }, select: { availableAt: true } }),
    db.organizerPayout.aggregate({ where: { organizerId, status: "PAID" }, _sum: { amount: true } }),
    db.organizerPayout.aggregate({ where: { organizerId, status: { in: ["REQUESTED", "PROCESSING"] } }, _sum: { amount: true } }),
    openDisputeHold(organizerId, db),
  ]);
  return {
    available: round2(Number(availableRow._sum.amount ?? 0) - disputeHold),
    pending: round2(Number(pendingRow._sum.amount ?? 0)),
    nextReleaseAt: nextRelease?.availableAt ?? null,
    paidOut: round2(Number(paidRow._sum.amount ?? 0)),
    requested: round2(Number(requestedRow._sum.amount ?? 0)),
    disputeHold,
  };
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
    if (organizer?.paymentCollectionMode !== "PLATFORM_MANAGED") throw new LedgerError("NOT_MANAGED", "This organizer is not set up for payouts.");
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
