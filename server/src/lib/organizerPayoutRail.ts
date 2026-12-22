import { prisma } from "./prisma";
import { decryptSecret } from "./paymentAccounts";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { LedgerError, assertOrganizerNotSuspended, assertPayable } from "./organizerLedger";
import { sendOpsAlert } from "./opsAlert";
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
 * first (under a row lock), so two admins cannot both send it. Razorpay only recognises a repeat when both the
 * idempotency key and the body are the same, so the destination it gave us is saved before the first transfer and
 * reused: pressing Send again after an unclear failure never pays twice. The bank's answer arrives by webhook.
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
    // A retry may only be repeating a transfer that already left, so it is not checked against the balance again.
    if (retryable) await assertOrganizerNotSuspended(tx, current.organizerId);
    else await assertPayable(tx, current.organizerId);
    return tx.organizerPayout.update({
      where: { id: current.id },
      data: { status: "PROCESSING", rail: "RAZORPAYX", processedByUserId: params.adminUserId },
    });
  });

  const fundAccountId = payout.providerFundAccountId ?? (await prepareFundAccount(client, payout));
  try {
    const sent = await client.createPayout({
      fundAccountId,
      amountRupees: Number(payout.amount),
      referenceId: payout.id,
      narration: "ExhibitTix payout",
      // Razorpay accepts 4 to 36 characters here; a payout id is a 36 character UUID.
      idempotencyKey: payout.id,
    });
    return await prisma.organizerPayout.update({ where: { id: payout.id }, data: { providerPayoutId: sent.providerPayoutId } });
  } catch (error) {
    if (error instanceof RazorpayXError && error.definitive) {
      // Refused for good: nothing was sent, so the request goes back to the waiting list.
      await prisma.organizerPayout.updateMany({ where: { id: payout.id, status: "PROCESSING", providerPayoutId: null }, data: { status: "REQUESTED", rail: "MANUAL" } });
      throw new LedgerError("RAIL_REFUSED", `Razorpay did not accept this payout: ${error.message}`);
    }
    if (error instanceof RazorpayXError) throw unsure();
    throw error;
  }
}

const unsure = () => new LedgerError("RAIL_UNSURE", "We could not confirm whether Razorpay received this payout. Press Send again in a moment; it will not pay twice.");

/** Registers the bank account with RazorpayX. No money moves here, so any failure simply frees the request again. */
async function prepareFundAccount(client: RazorpayXClient, payout: { id: string; organizerId: string; destination: unknown; accountNumberEncrypted: string }): Promise<string> {
  const destination = payout.destination as DestinationShape;
  let fundAccountId: string;
  try {
    const contactId = await client.createContact({ name: destination.accountHolderName, referenceId: payout.organizerId });
    fundAccountId = await client.createFundAccount({
      contactId,
      name: destination.accountHolderName,
      ifsc: destination.ifsc,
      accountNumber: decryptSecret(payout.accountNumberEncrypted),
    });
  } catch (error) {
    const freed = await prisma.organizerPayout.updateMany({
      where: { id: payout.id, status: "PROCESSING", providerPayoutId: null, providerFundAccountId: null },
      data: { status: "REQUESTED", rail: "MANUAL" },
    });
    // Another admin pressed Send at the same time and got further: their transfer may be on its way.
    if (freed.count === 0) throw unsure();
    if (error instanceof RazorpayXError) throw new LedgerError("RAIL_REFUSED", `Razorpay did not accept this payout: ${error.message}`);
    throw error;
  }
  // The first one saved wins, so two sends at the same moment still make the same transfer request.
  await prisma.organizerPayout.updateMany({ where: { id: payout.id, providerFundAccountId: null }, data: { providerFundAccountId: fundAccountId } });
  const saved = await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id }, select: { status: true, providerFundAccountId: true } });
  if (saved.status !== "PROCESSING" || !saved.providerFundAccountId) throw new LedgerError("PAYOUT_NOT_OPEN", "This payout has already been handled.");
  return saved.providerFundAccountId;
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
    where: { OR: [{ providerPayoutId: event.providerPayoutId }, ...(event.referenceId ? [{ id: event.referenceId }] : [])] },
    select: { id: true },
  });
  if (!payout) return null;

  const isFailure = ["payout.failed", "payout.rejected", "payout.reversed", "payout.cancelled"].includes(event.eventType);
  const isSuccess = event.eventType === "payout.processed";
  if (!isSuccess && !isFailure) return { payoutId: payout.id, outcome: "ignored" };

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "organizer_payouts" WHERE "id" = ${payout.id} FOR UPDATE`;
    const current = await tx.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    if (isSuccess) {
      if (current.status === "PAID" && current.providerPayoutId === event.providerPayoutId) return { outcome: "ignored" as const, current };
      // The bank says this money has left. That also settles a request that had gone back to the waiting list.
      if (current.status !== "PROCESSING" && current.status !== "REQUESTED") return { outcome: "ignored" as const, current, conflict: true };
      const updated = await tx.organizerPayout.update({
        where: { id: current.id },
        data: { status: "PAID", rail: "RAZORPAYX", processedAt: new Date(), bankReference: event.utr ?? event.providerPayoutId, providerPayoutId: current.providerPayoutId ?? event.providerPayoutId },
      });
      return { outcome: "paid" as const, current: updated };
    }
    if (current.rail !== "RAZORPAYX" || (current.providerPayoutId && current.providerPayoutId !== event.providerPayoutId)) return { outcome: "ignored" as const, current };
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

  if ("conflict" in result) {
    void sendOpsAlert({
      kind: "payout",
      key: `payout:${payout.id}`,
      summary: "RazorpayX paid a payout that was already closed here; check that it was not paid twice",
      details: { payoutId: payout.id, status: result.current.status, providerPayoutId: event.providerPayoutId },
    });
  }
  if (result.outcome === "paid") {
    await notifyPayoutOutcome("PAYOUT_PAID", result.current.id, null, { organizerId: result.current.organizerId, amount: Number(result.current.amount).toFixed(2), bankReference: result.current.bankReference ?? "" });
  } else if (result.outcome === "returned") {
    await notifyPayoutOutcome("PAYOUT_DECLINED", result.current.id, null, { organizerId: result.current.organizerId, amount: Number(result.current.amount).toFixed(2), reason: result.current.rejectionReason ?? "The bank transfer failed." });
  }
  return { payoutId: payout.id, outcome: result.outcome };
}

/**
 * For a payout stuck "on its way" because the webhook never came: asks RazorpayX where it stands and applies the
 * answer through the same path as the webhook (so it is idempotent and cannot pay or return money twice). A payout
 * Razorpay still reports as queued, pending or processing is left alone.
 */
export async function checkPayoutWithRazorpayX(params: { payoutId: string; client?: RazorpayXClient }): Promise<{ razorpayStatus: string; outcome: "paid" | "returned" | "ignored" | "still_waiting" }> {
  const client = params.client ?? (() => {
    const config = razorpayXConfigFromEnv();
    return config ? new RazorpayXClient(config) : null;
  })();
  if (!client) throw new LedgerError("RAIL_OFF", "Razorpay payouts are not set up on this server.");
  const payout = await prisma.organizerPayout.findUnique({ where: { id: params.payoutId }, select: { id: true, status: true, providerPayoutId: true } });
  if (!payout) throw new LedgerError("PAYOUT_NOT_FOUND", "Payout not found.");
  if (!payout.providerPayoutId) throw new LedgerError("PAYOUT_NOT_OPEN", "This payout was never sent to Razorpay. Use Send again instead.");
  if (payout.status !== "PROCESSING") throw new LedgerError("PAYOUT_NOT_OPEN", "This payout has already been handled.");
  let remote;
  try {
    remote = await client.fetchPayout(payout.providerPayoutId);
  } catch (error) {
    if (error instanceof RazorpayXError) throw new LedgerError("RAIL_UNSURE", `Could not read the payout from Razorpay: ${error.message}`);
    throw error;
  }
  const final = ["payout.processed", "payout.reversed", "payout.rejected", "payout.failed", "payout.cancelled"].includes(remote.eventType);
  if (!final) return { razorpayStatus: remote.status, outcome: "still_waiting" };
  const applied = await applyRazorpayXPayoutEvent({ ...remote, referenceId: payout.id });
  return { razorpayStatus: remote.status, outcome: applied?.outcome ?? "ignored" };
}
