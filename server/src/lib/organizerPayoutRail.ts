import { prisma } from "./prisma";
import { decryptSecret } from "./paymentAccounts";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { LedgerError, assertOrganizerNotSuspended } from "./organizerLedger";
import { RazorpayXClient, RazorpayXError, razorpayXConfigFromEnv, type RazorpayXPayoutEvent } from "./payments/razorpayX";

/** Tells the organizer's payment managers. A failed notice must never undo the payout, so errors are only logged. */
export async function notifyPayoutOutcome(eventType: "PAYOUT_PAID" | "PAYOUT_DECLINED", payoutId: string, actorUserId: string | null, payload: Record<string, string>) {
  await enqueueNotificationIntent({
    eventKey: `payout:${payoutId}:${eventType}`,
    idempotencyKey: `payout:${payoutId}:${eventType}`,
    eventType,
    entityType: "OrganizerPayout",
    entityId: payoutId,
    payload,
    actorUserId: actorUserId ?? undefined,
  }).catch((error) => console.error(JSON.stringify({ event: "payout_notice_error", message: String(error) })));
}

export function isRazorpayXConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return razorpayXConfigFromEnv(env) !== null;
}

interface DestinationShape { accountHolderName: string; ifsc: string }

/**
 * The admin sends a waiting request through RazorpayX instead of paying by hand. The payout moves to PROCESSING
 * first (under a row lock), so two admins cannot both send it; the transfer carries an idempotency key, so
 * pressing Send again after an unclear failure never pays twice. The bank's answer arrives by webhook.
 */
export async function sendPayoutViaRazorpayX(params: { payoutId: string; adminUserId: string; client?: RazorpayXClient }) {
  const client = params.client ?? (() => {
    const config = razorpayXConfigFromEnv();
    return config ? new RazorpayXClient(config) : null;
  })();
  if (!client) throw new LedgerError("RAIL_OFF", "Razorpay payouts are not set up on this server.");

  const payout = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "organizer_payouts" WHERE "id" = ${params.payoutId} FOR UPDATE`;
    const current = await tx.organizerPayout.findUnique({ where: { id: params.payoutId } });
    if (!current) throw new LedgerError("PAYOUT_NOT_FOUND", "Payout not found.");
    const retryable = current.status === "PROCESSING" && !current.providerPayoutId;
    if (current.status !== "REQUESTED" && !retryable) throw new LedgerError("PAYOUT_NOT_OPEN", "This payout has already been handled.");
    await assertOrganizerNotSuspended(tx, current.organizerId);
    return tx.organizerPayout.update({
      where: { id: current.id },
      data: { status: "PROCESSING", rail: "RAZORPAYX", processedByUserId: params.adminUserId },
    });
  });

  const destination = payout.destination as unknown as DestinationShape;
  try {
    const contactId = await client.createContact({ name: destination.accountHolderName, referenceId: payout.organizerId });
    const fundAccountId = await client.createFundAccount({
      contactId,
      name: destination.accountHolderName,
      ifsc: destination.ifsc,
      accountNumber: decryptSecret(payout.accountNumberEncrypted),
    });
    const sent = await client.createPayout({
      fundAccountId,
      amountRupees: Number(payout.amount),
      referenceId: payout.id,
      narration: "ExhibitTix payout",
      idempotencyKey: `exhibittix-payout-${payout.id}`,
    });
    return await prisma.organizerPayout.update({ where: { id: payout.id }, data: { providerPayoutId: sent.providerPayoutId } });
  } catch (error) {
    if (error instanceof RazorpayXError && error.definitive) {
      // Refused for good: nothing was sent, so the request goes back to the waiting list.
      await prisma.organizerPayout.updateMany({ where: { id: payout.id, status: "PROCESSING", providerPayoutId: null }, data: { status: "REQUESTED", rail: "MANUAL" } });
      throw new LedgerError("RAIL_REFUSED", `Razorpay did not accept this payout: ${error.message}`);
    }
    if (error instanceof RazorpayXError) {
      throw new LedgerError("RAIL_UNSURE", "We could not confirm whether Razorpay received this payout. Press Send again in a moment; it will not pay twice.");
    }
    throw error;
  }
}

export interface AppliedPayoutEvent {
  payoutId: string;
  outcome: "paid" | "returned" | "ignored";
}

/**
 * Applies the bank's answer from a RazorpayX webhook. Safe to receive twice. A payout that fails (or is reversed by
 * the bank after being paid) gives the money back to the organizer's available balance.
 */
export async function applyRazorpayXPayoutEvent(event: RazorpayXPayoutEvent): Promise<AppliedPayoutEvent | null> {
  const payout = await prisma.organizerPayout.findFirst({
    where: { OR: [{ providerPayoutId: event.providerPayoutId }, ...(event.referenceId ? [{ id: event.referenceId, rail: "RAZORPAYX" }] : [])] },
    select: { id: true },
  });
  if (!payout) return null;

  const isFailure = ["payout.failed", "payout.rejected", "payout.reversed", "payout.cancelled"].includes(event.eventType);
  const isSuccess = event.eventType === "payout.processed";
  if (!isSuccess && !isFailure) return { payoutId: payout.id, outcome: "ignored" };

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "organizer_payouts" WHERE "id" = ${payout.id} FOR UPDATE`;
    const current = await tx.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    if (current.rail !== "RAZORPAYX") return { outcome: "ignored" as const, current };
    if (isSuccess) {
      if (current.status !== "PROCESSING") return { outcome: "ignored" as const, current };
      const updated = await tx.organizerPayout.update({
        where: { id: current.id },
        data: { status: "PAID", processedAt: new Date(), bankReference: event.utr ?? event.providerPayoutId, providerPayoutId: current.providerPayoutId ?? event.providerPayoutId },
      });
      return { outcome: "paid" as const, current: updated };
    }
    // Failure: allowed while processing, or after "paid" when the bank sends the money back (payout.reversed).
    if (current.status !== "PROCESSING" && !(current.status === "PAID" && event.eventType === "payout.reversed")) return { outcome: "ignored" as const, current };
    const reason = `Bank transfer failed${event.failureReason ? `: ${event.failureReason}` : ""}`.slice(0, 300);
    const updated = await tx.organizerPayout.update({
      where: { id: current.id },
      data: { status: "REJECTED", processedAt: new Date(), rejectionReason: reason },
    });
    await tx.organizerLedgerEntry.create({
      data: {
        organizerId: current.organizerId,
        type: "PAYOUT_REVERSAL",
        amount: current.amount,
        availableAt: new Date(),
        payoutId: current.id,
        note: "Bank transfer failed",
        idempotencyKey: `payout-reversal:${current.id}`,
      },
    });
    return { outcome: "returned" as const, current: updated };
  });

  if (result.outcome === "paid") {
    await notifyPayoutOutcome("PAYOUT_PAID", result.current.id, null, { organizerId: result.current.organizerId, amount: Number(result.current.amount).toFixed(2), bankReference: result.current.bankReference ?? "" });
  } else if (result.outcome === "returned") {
    await notifyPayoutOutcome("PAYOUT_DECLINED", result.current.id, null, { organizerId: result.current.organizerId, amount: Number(result.current.amount).toFixed(2), reason: result.current.rejectionReason ?? "The bank transfer failed." });
  }
  return { payoutId: payout.id, outcome: result.outcome };
}
