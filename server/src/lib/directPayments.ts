import { Prisma, type OrganizerDirectPaymentSettings } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./prisma";
import { applyPaymentOutcome } from "./paymentService";
import { logAudit } from "./audit";
import { generateQrDataUrl } from "./qrcode";
import { PaymentAccountError, resolveCheckoutAccount } from "./paymentAccounts";

/**
 * "Pay the organizer directly" (UPI or bank transfer).
 *
 * The buyer pays the organizer in their own UPI app and types the payment
 * reference (UTR). Nothing is issued until the organizer checks their bank and
 * confirms. ExhibitTix never holds or verifies the money, so:
 *  - no processing fee is added or deducted,
 *  - the hold on tickets is kept until the organizer decides (or the deadline passes),
 *  - refunds are made by the organizer outside the app and only recorded here.
 */
import { DIRECT_PAYMENT_PROVIDER } from "./directPaymentConstants";

export { DIRECT_PAYMENT_PROVIDER };

/** How long the buyer has to pay and type the reference after starting checkout. */
export const DIRECT_PAYMENT_SUBMIT_MINUTES = 15;

/** How long the organizer has to confirm after the buyer typed the reference. */
export const DIRECT_PAYMENT_CONFIRM_HOURS = 48;

/** A UPI ID is handle@provider, for example name@okhdfcbank. */
const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;

export const directPaymentSettingsSchema = z.object({
  enabled: z.boolean(),
  upiId: z.string().trim().max(100).regex(UPI_ID_PATTERN, "Enter a UPI ID like yourname@okhdfcbank"),
  payeeName: z.string().trim().min(2, "Enter the name buyers will see").max(100),
  instructions: z.string().trim().max(500).optional().nullable(),
}).strict();

/**
 * A payment reference as banks show it: a UPI UTR is 12 digits; NEFT/IMPS/RTGS
 * references are up to 22 letters and digits. Spaces and dashes are dropped.
 */
export const utrSchema = z.string()
  .transform((value) => value.replace(/[\s-]/g, "").toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{8,22}$/, "Enter the payment reference number (UTR) from your UPI or bank app: 8 to 22 letters and digits"));

/** The stored, globally unique provider payment id for a reference. One reference can settle only one order. */
export function directProviderPaymentId(utr: string): string {
  return `direct_${utr}`;
}

export function directProviderOrderId(paymentId: string): string {
  return `direct_${paymentId}`;
}

export function isDirectPayment(payment: { provider: string | null }): boolean {
  return payment.provider === DIRECT_PAYMENT_PROVIDER;
}

export async function findEnabledDirectSettings(
  organizerId: string,
  client: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<OrganizerDirectPaymentSettings | null> {
  const settings = await client.organizerDirectPaymentSettings.findUnique({ where: { organizerId } });
  return settings?.enabled ? settings : null;
}

/**
 * Which ways a buyer can pay this organizer for a paid order: through the
 * organizer's connected gateway (card, UPI, netbanking, checked automatically)
 * and/or straight to the organizer's UPI with the organizer confirming.
 */
export async function checkoutPaymentOptions(organizerId: string): Promise<{ gateway: boolean; direct: boolean }> {
  let gateway = true;
  try {
    await resolveCheckoutAccount(organizerId);
  } catch (error) {
    if (!(error instanceof PaymentAccountError)) throw error;
    gateway = false;
  }
  return { gateway, direct: Boolean(await findEnabledDirectSettings(organizerId)) };
}

/** A standard UPI payment link: any UPI app opens it with the payee and amount filled in. */
export function upiPaymentUri(settings: Pick<OrganizerDirectPaymentSettings, "upiId" | "payeeName">, amount: number, note: string): string {
  const params = new URLSearchParams({
    pa: settings.upiId,
    pn: settings.payeeName,
    am: amount.toFixed(2),
    cu: "INR",
    tn: note.slice(0, 50),
  });
  return `upi://pay?${params.toString()}`;
}

/** What the buyer needs to pay the organizer, with a QR any UPI app can scan. Never includes anything secret. */
export async function directCheckoutView(params: {
  settings: Pick<OrganizerDirectPaymentSettings, "upiId" | "payeeName" | "instructions">;
  paymentId: string;
  amount: number;
  currency: string;
  note: string;
}) {
  const upiUri = params.currency === "INR" ? upiPaymentUri(params.settings, params.amount, params.note) : null;
  return {
    provider: DIRECT_PAYMENT_PROVIDER,
    providerOrderId: directProviderOrderId(params.paymentId),
    publicKey: null,
    amount: params.amount,
    currency: params.currency,
    direct: {
      upiId: params.settings.upiId,
      payeeName: params.settings.payeeName,
      instructions: params.settings.instructions ?? null,
      upiUri,
      qrDataUrl: upiUri ? await generateQrDataUrl(upiUri) : null,
      reference: params.note,
    },
  };
}

/** The short note put on the UPI payment, so the organizer can match it in their bank app. */
export function directPaymentNote(orderId: string): string {
  return `ExhibitTix ${orderId.slice(0, 8).toUpperCase()}`;
}

export type DirectDecision = "confirm" | "reject";

export class DirectPaymentError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 409) {
    super(message);
    this.name = "DirectPaymentError";
  }
}

/**
 * The organizer confirms (money arrived) or rejects (no such payment) a direct
 * payment. Runs inside the caller's transaction, which already holds the
 * organizer lock and checked permission. Only a payment the buyer has
 * submitted a reference for, with every ticket hold still live, can be confirmed.
 */
export async function decideDirectTicketPayment(
  tx: Prisma.TransactionClient,
  params: { paymentId: string; organizerId: string; decision: DirectDecision; reason?: string },
) {
  await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${params.paymentId} FOR UPDATE`;
  const payment = await tx.payment.findUnique({
    where: { id: params.paymentId },
    include: { eventTicketOrder: { include: { event: { select: { organizerId: true } }, reservations: { select: { status: true, expiresAt: true } } } } },
  });
  const order = payment?.eventTicketOrder;
  if (!payment || !order || order.event.organizerId !== params.organizerId || !isDirectPayment(payment)) {
    throw new DirectPaymentError("NOT_FOUND", "Payment not found", 404);
  }
  if (payment.status !== "pending" || order.status !== "PAYMENT_PENDING") {
    throw new DirectPaymentError("NOT_AWAITING_CONFIRMATION", "This payment is not waiting for confirmation any more");
  }
  const now = new Date();
  if (order.reservations.some((reservation) => reservation.status !== "ACTIVE" || reservation.expiresAt <= now)) {
    throw new DirectPaymentError("HOLD_EXPIRED", "The time to confirm this payment has passed and the tickets were released. If the money arrived, return it to the buyer and ask them to book again.");
  }

  const outcome = params.decision === "confirm"
    ? await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: payment.providerPaymentId ?? undefined }, tx)
    : await applyPaymentOutcome(payment.id, "failed", { failureReason: params.reason?.trim() || "The organizer could not find this payment" }, tx);
  if (!outcome.applied) throw new DirectPaymentError("CONFLICT", "This payment could not be updated. Refresh and try again.");
  // Every hold was live under the payment lock, so a confirmed order is always issued.
  if ("requiresRefund" in outcome && outcome.requiresRefund) {
    throw new DirectPaymentError("HOLD_EXPIRED", "The tickets were released before this payment could be confirmed.");
  }
  return { payment: outcome.payment, orderId: order.id, eventId: order.eventId };
}

/**
 * Direct payments whose ticket holds have run out (the buyer never typed a
 * reference, or the organizer never decided) are closed as failed so the
 * buyer sees a final status. Idempotent; safe to run from the expiry loop.
 */
export async function closeExpiredDirectTicketPayments(params: { now?: Date; batchSize?: number } = {}): Promise<number> {
  const now = params.now ?? new Date();
  const candidates = await prisma.payment.findMany({
    where: {
      provider: DIRECT_PAYMENT_PROVIDER,
      status: { in: ["created", "pending"] },
      eventTicketOrder: { status: "PAYMENT_PENDING", reservations: { some: { OR: [{ status: { not: "ACTIVE" } }, { expiresAt: { lte: now } }] } } },
    },
    select: { id: true, status: true },
    take: Math.min(Math.max(params.batchSize ?? 200, 1), 1000),
  });
  let closed = 0;
  for (const candidate of candidates) {
    const reason = candidate.status === "created"
      ? "The payment reference was not entered in time"
      : "The organizer did not confirm the payment in time";
    const result = await applyPaymentOutcome(candidate.id, "failed", { failureReason: reason });
    if (result.applied) closed += 1;
  }
  return closed;
}

export async function auditDirectDecision(params: { actorUserId: string; paymentId: string; orderId: string; eventId: string; organizerId: string; decision: DirectDecision; reason?: string }) {
  await logAudit({
    actorUserId: params.actorUserId,
    action: params.decision === "confirm" ? "payment.direct.confirmed" : "payment.direct.rejected",
    entityType: "Payment",
    entityId: params.paymentId,
    metadata: { eventTicketOrderId: params.orderId, eventId: params.eventId, organizerId: params.organizerId, reason: params.reason ?? null },
  });
}
