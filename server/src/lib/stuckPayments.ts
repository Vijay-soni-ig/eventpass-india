import { Prisma, type PaymentStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { getProviderForPayment } from "./paymentAccounts";
import { sendOpsAlert } from "./opsAlert";
import { logAudit } from "./audit";

/**
 * "Charged but not confirmed": a customer's payment was captured at the gateway, but the webhook never
 * reached us and the checkout callback never came back, so the payment (and the ticket, stall or plan
 * behind it) is still pending here. The gateway retries webhooks for a day and the checkout callback
 * verifies in the browser, so this is rare, but a customer who paid and has nothing is the worst case.
 *
 * This check is READ ONLY for money: it asks the gateway about orders that have sat unpaid here for a
 * while, and when one holds a captured payment it flags the payment and emails the operator. It never
 * marks anything paid itself. Fix: resend the "payment.captured" webhook from the gateway dashboard, so
 * the normal, signature-checked path confirms it (and refunds it if the hold had already lapsed).
 */
export const STUCK_AFTER_MS = 30 * 60_000;
export const STUCK_GIVE_UP_MS = 3 * 24 * 60 * 60_000;
const BATCH = 100;

export interface StuckPayment {
  paymentId: string;
  providerOrderId: string;
  providerPaymentId: string;
  amount: number;
  currency: string;
}

/** Not yet paid here. "failed" too: a retry in the same checkout can be captured after an earlier attempt failed. */
const OPEN_STATUSES: PaymentStatus[] = ["created", "pending", "failed"];

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Payments still open here whose gateway order holds a captured payment. Failures per payment are skipped, not fatal. */
export async function findStuckPayments(now = Date.now()): Promise<StuckPayment[]> {
  const candidates = await prisma.payment.findMany({
    where: {
      status: { in: OPEN_STATUSES },
      providerOrderId: { not: null },
      provider: { not: "mock" },
      createdAt: { lte: new Date(now - STUCK_AFTER_MS), gte: new Date(now - STUCK_GIVE_UP_MS) },
    },
    orderBy: { createdAt: "asc" },
    take: BATCH,
    select: { id: true, providerOrderId: true, paymentAccountId: true },
  });

  const found: StuckPayment[] = [];
  for (const payment of candidates) {
    try {
      const provider = await getProviderForPayment(payment);
      const attempts = await provider.fetchOrderPayments(payment.providerOrderId as string);
      const captured = attempts.find((attempt) => attempt.status === "captured");
      if (captured) {
        found.push({ paymentId: payment.id, providerOrderId: payment.providerOrderId as string, providerPaymentId: captured.providerPaymentId, amount: captured.amount, currency: captured.currency });
      }
    } catch (error) {
      console.error(JSON.stringify({ event: "stuck_payment_lookup_failed", paymentId: payment.id, errorName: error instanceof Error ? error.name : "unknown" }));
    }
  }
  return found;
}

/** Runs the check, flags each newly found payment once and emails the operator. Returns how many were newly flagged. */
export async function runStuckPaymentCheck(now = Date.now()): Promise<number> {
  const found = await findStuckPayments(now);
  let flagged = 0;
  for (const item of found) {
    const payment = await prisma.payment.findUnique({ where: { id: item.paymentId }, select: { status: true, metadata: true } });
    if (!payment || !OPEN_STATUSES.includes(payment.status)) continue;
    const metadata = asObject(payment.metadata);
    if (metadata.stuck) continue;
    await prisma.payment.update({
      where: { id: item.paymentId },
      data: { metadata: { ...metadata, stuck: { detectedAt: new Date(now).toISOString(), providerPaymentId: item.providerPaymentId } } as Prisma.InputJsonValue },
    });
    await logAudit({ actorUserId: null, action: "payment.stuck_detected", entityType: "Payment", entityId: item.paymentId, metadata: { providerPaymentId: item.providerPaymentId } });
    void sendOpsAlert({
      kind: "payment_webhook",
      key: `stuck_payment:${item.paymentId}`,
      summary: "A customer paid at the gateway but we have not confirmed it",
      details: { paymentId: item.paymentId, providerOrderId: item.providerOrderId, providerPaymentId: item.providerPaymentId, fix: "Resend the payment.captured webhook from the gateway dashboard" },
    });
    flagged += 1;
  }
  return flagged;
}

/** Payments flagged by the check that are still unconfirmed, for the admin dashboard. */
export async function listFlaggedStuckPayments(): Promise<Array<{ id: string; createdAt: Date; amount: number }>> {
  const rows = await prisma.payment.findMany({
    where: { status: { in: OPEN_STATUSES }, metadata: { path: ["stuck"], not: Prisma.AnyNull } },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: { id: true, createdAt: true, amount: true },
  });
  return rows.map((row) => ({ id: row.id, createdAt: row.createdAt, amount: Number(row.amount) }));
}
