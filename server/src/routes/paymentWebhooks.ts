import { sendOpsAlert } from "../lib/opsAlert";
import { recordProviderDispute } from "../lib/paymentDisputes";
import { Router, type Request, type Response } from "express";
import { getPaymentProvider, type PaymentProvider } from "../lib/payments";
import { getProviderForAccountId } from "../lib/paymentAccounts";
import { prisma } from "../lib/prisma";
import { applyPaymentOutcome, recordWebhookEvent } from "../lib/paymentService";
import { finalizeRefundFailure, finalizeRefundSuccess, requestRefund } from "../lib/refundService";

const router = Router();

/**
 * A captured payment that needs a compensation refund but has no user to
 * attribute the refund to would otherwise stay unrefunded and unnoticed.
 * Emit a structured, PII-free event so log alerts can pick it up.
 */
function logCompensationSkipped(paymentId: string, source: "ticket" | "stall" | "featured" | "inline") {
  console.error(JSON.stringify({ event: "late_payment_compensation_skipped", paymentId, source, reason: "no_requesting_user" }));
}

/**
 * A captured payment cannot be silently discarded just because its webhook
 * is replayed. The normal payment outcome path can mark a late ticket order
 * FAILED while leaving the payment financially PAID; this helper ensures the
 * corresponding compensation refund is recorded exactly once.
 */
async function ensureLatePaymentCompensation(paymentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      eventTicketOrder: { include: { reservations: true } },
      stallBooking: { include: { stall: true, instalment: true } },
      featuredListing: { select: { payerUserId: true, paidAt: true, startsAt: true, status: true } },
    },
  });
  if (!payment || payment.status !== "paid") return;

  const order = payment.eventTicketOrder;
  const lateTicketCapture = Boolean(
    order &&
    order.status === "FAILED" &&
    order.reservations.some((reservation) => reservation.status !== "ACTIVE" || reservation.expiresAt <= new Date())
  );
  // applyPaymentOutcome deliberately leaves a cancelled stall booking and its
  // inventory untouched when a provider reports a late capture. Replays must
  // still recover the compensation request if the first webhook failed after
  // recording the payment but before creating the refund.
  const stallBooking = payment.stallBooking;
  const lateStallCapture = Boolean(
    stallBooking &&
    // A part of a payment plan that this payment did settle is never late, whatever became of the stall since.
    stallBooking.instalment?.paidPaymentId !== payment.id &&
    (
      stallBooking.instalment !== null ||
      stallBooking.paymentStatus === "cancelled" ||
      stallBooking.stall.status !== "sold" ||
      (stallBooking.exhibitionExhibitorId != null &&
        stallBooking.stall.exhibitionExhibitorId !== stallBooking.exhibitionExhibitorId)
    )
  );
  // Paid, but never started: it was already featured, or no longer public, when the money arrived.
  const featured = payment.featuredListing;
  const unstartedFeatured = Boolean(featured && featured.paidAt && !featured.startsAt && featured.status !== "REFUNDED");
  if (!lateTicketCapture && !lateStallCapture && !unstartedFeatured) return;

  const requestedByUserId = order?.userId ?? payment.stallBooking?.buyerUserId ?? featured?.payerUserId;
  if (!requestedByUserId) {
    logCompensationSkipped(payment.id, lateTicketCapture ? "ticket" : lateStallCapture ? "stall" : "featured");
    return;
  }

  await requestRefund({
    paymentId: payment.id,
    reason: "ADMINISTRATIVE",
    reasonNote: lateTicketCapture
      ? "Captured payment arrived after the ticket reservation expired or was cancelled"
      : lateStallCapture
        ? "Captured exhibitor stall payment arrived after the payment attempt was cancelled; booking state was not reactivated"
        : "Featured listing was paid but could not start",
    idempotencyKey: `late-payment-compensation:${payment.id}`,
    requestedByUserId,
  });
}

/**
 * Authoritative gateway webhook receiver. Mounted with express.raw() so the
 * exact signed bytes are verified before parsing or mutating financial state.
 */
router.post("/:provider", async (req, res) => {
  const provider = getPaymentProvider();
  if (req.params.provider !== provider.name) return res.status(404).json({ error: "Unknown payment provider" });
  return handleWebhook(req, res, provider, null);
});

/**
 * An organizer's own connected account. Its webhook is signed with that
 * account's own secret, and it may only touch payments opened on that same
 * account: a valid signature from organizer A can never move organizer B's
 * payment or refund.
 */
router.post("/:provider/accounts/:accountId", async (req, res) => {
  let provider: PaymentProvider;
  try {
    provider = await getProviderForAccountId(req.params.accountId);
  } catch {
    return res.status(404).json({ error: "Unknown payment account" });
  }
  if (req.params.provider !== provider.name) return res.status(404).json({ error: "Unknown payment provider" });
  return handleWebhook(req, res, provider, req.params.accountId);
});

async function handleWebhook(req: Request, res: Response, provider: PaymentProvider, paymentAccountId: string | null) {
  const rawBody = req.body as Buffer;
  const signatureHeader = (req.headers["x-razorpay-signature"] ?? req.headers["x-mock-signature"]) as string | undefined;
  const providerEventIdHeader = req.headers["x-razorpay-event-id"];
  const providerEventId = Array.isArray(providerEventIdHeader) ? providerEventIdHeader[0] : providerEventIdHeader;

  if (!provider.verifyWebhookSignature(rawBody, signatureHeader)) return res.status(400).json({ error: "Invalid webhook signature" });

  // Signature is valid, so any rejection from here on is a real provider event we could not apply
  // (mismatch, missing mapping, server error). Alert the operator; payment handling is unchanged.
  res.on("finish", () => {
    if (res.statusCode < 400) return;
    void sendOpsAlert({
      kind: "payment_webhook",
      key: `payment_webhook:${provider.name}:${res.statusCode}`,
      summary: `Payment webhook from ${provider.name} was rejected (HTTP ${res.statusCode})`,
      details: { provider: provider.name, status: res.statusCode, providerEventId: providerEventId ?? null, paymentAccountId },
    });
  });

  let event;
  try {
    event = provider.parseWebhookEvent(rawBody, providerEventId);
  } catch {
    return res.status(400).json({ error: "Invalid webhook payload" });
  }

  // Card disputes (chargebacks) are recorded, never applied to a booking: the organizer answers them in the
  // provider's dashboard. Resolve the payment by provider payment id and the same account the webhook is for.
  if (event.dispute) {
    const disputed = event.providerPaymentId
      ? await prisma.payment.findUnique({ where: { providerPaymentId: event.providerPaymentId }, select: { id: true, paymentAccountId: true } })
      : null;
    if (!disputed) {
      console.error(JSON.stringify({ event: "payment_dispute_unknown_payment", providerEventId: event.providerEventId }));
      return res.status(200).json({ received: true, ignored: "unknown_payment" });
    }
    if (disputed.paymentAccountId !== paymentAccountId) return res.status(400).json({ error: "Payment account mismatch" });
    const recorded = await recordWebhookEvent({ provider: provider.name, providerEventId: event.providerEventId, eventType: event.eventType, payload: event.raw, paymentId: disputed.id });
    if (recorded.identityConflict) return res.status(409).json({ error: "Webhook event ID conflicts with a previously recorded event" });
    // Replays are harmless: the dispute row only ever moves forward.
    await recordProviderDispute({ paymentId: disputed.id, provider: provider.name, dispute: event.dispute });
    return res.status(200).json({ received: true, ...(recorded.isDuplicate ? { duplicate: true } : {}) });
  }

  // Refund webhooks are validated against the local refund ledger before
  // the webhook event is recorded as processed. This prevents a validly
  // signed provider payload with the wrong amount/payment/order identity from
  // mutating local financial state or being permanently marked duplicate.
  if (event.eventType === "refund.processed" || event.eventType === "refund.failed") {
    if (!event.providerRefundId) return res.status(400).json({ error: "Refund webhook is missing provider refund id" });
    if (!event.providerPaymentId) return res.status(400).json({ error: "Refund webhook is missing provider payment id" });

    let refund = await prisma.refund.findUnique({
      where: { providerRefundId: event.providerRefundId },
      include: { payment: { select: { providerPaymentId: true, providerOrderId: true, paymentAccountId: true } } },
    });

    // A provider can deliver a terminal refund event after creating the remote refund
    // but before requestRefund persists providerRefundId locally. New refund
    // requests carry our immutable Refund.id in provider notes so this signed
    // callback can resolve the exact local reservation without guessing among
    // multiple partial refunds for the same payment.
    if (!refund && event.providerRefundReference) {
      const referenced = await prisma.refund.findUnique({
        where: { id: event.providerRefundReference },
        include: { payment: { select: { providerPaymentId: true, providerOrderId: true, paymentAccountId: true } } },
      });
      if (referenced) {
        if (referenced.provider !== provider.name) return res.status(400).json({ error: "Refund provider mismatch" });
        if (referenced.payment.paymentAccountId !== paymentAccountId) return res.status(400).json({ error: "Payment account mismatch" });
        if (!event.providerPaymentId || referenced.payment.providerPaymentId !== event.providerPaymentId) {
          return res.status(400).json({ error: "Refund payment mismatch" });
        }
        if (event.providerOrderId && referenced.payment.providerOrderId !== event.providerOrderId) {
          return res.status(400).json({ error: "Refund order mismatch" });
        }
        if (event.refundAmount == null || Math.abs(event.refundAmount - Number(referenced.amount)) > 0.005) {
          return res.status(400).json({ error: "Refund amount mismatch" });
        }
        if (referenced.providerRefundId && referenced.providerRefundId !== event.providerRefundId) {
          return res.status(409).json({ error: "Refund provider identity mismatch" });
        }
        refund = referenced;
      }
    }

    if (!refund) return res.status(200).json({ received: true, reconciled: false });
    if (refund.provider !== provider.name) return res.status(400).json({ error: "Refund provider mismatch" });
    if (refund.payment.paymentAccountId !== paymentAccountId) return res.status(400).json({ error: "Payment account mismatch" });
    if (event.providerRefundReference && refund.id !== event.providerRefundReference) {
      return res.status(400).json({ error: "Refund reference mismatch" });
    }
    if (refund.providerRefundId && refund.providerRefundId !== event.providerRefundId) {
      return res.status(409).json({ error: "Refund provider identity mismatch" });
    }
    if (event.refundAmount == null || Math.abs(event.refundAmount - Number(refund.amount)) > 0.005) {
      return res.status(400).json({ error: "Refund amount mismatch" });
    }
    if (refund.payment.providerPaymentId !== event.providerPaymentId) {
      return res.status(400).json({ error: "Refund payment mismatch" });
    }
    if (event.providerOrderId && refund.payment.providerOrderId !== event.providerOrderId) {
      return res.status(400).json({ error: "Refund order mismatch" });
    }

    const refundId = refund.id;
    const finalize = () => event.eventType === "refund.failed"
      ? finalizeRefundFailure(refundId, "Payment provider reported the refund as failed", undefined, event.providerRefundId)
      : finalizeRefundSuccess(refundId, event.providerRefundId);

    const { isDuplicate, identityConflict } = await recordWebhookEvent({
      provider: provider.name,
      providerEventId: event.providerEventId,
      eventType: event.eventType,
      payload: event.raw,
      paymentId: refund.paymentId,
    });
    if (identityConflict) {
      return res.status(409).json({ error: "Webhook event ID conflicts with a previously recorded event" });
    }
    if (isDuplicate) {
      // The event can be persisted before local refund finalization succeeds.
      // Re-run the idempotent finalizer while the refund is still pending.
      const currentRefund = await prisma.refund.findUnique({
        where: { id: refund.id },
        select: { status: true },
      });
      if (currentRefund && (currentRefund.status === "PROCESSING" || currentRefund.status === "REQUESTED")) {
        await finalize();
        return res.status(200).json({ received: true, duplicate: true, reconciled: true });
      }
      return res.status(200).json({ received: true, duplicate: true });
    }

    await finalize();
    return res.status(200).json({ received: true, reconciled: true });
  }

  const payment = event.providerOrderId
    ? await prisma.payment.findUnique({
        where: { providerOrderId: event.providerOrderId },
        include: { eventTicketOrder: true, stallBooking: true, featuredListing: { select: { payerUserId: true } } },
      })
    : null;

  // A recognized financial outcome must not be acknowledged until it can be
  // tied to a local Payment. Razorpay retries non-2xx deliveries; returning
  // 2xx here would permanently acknowledge an event that cannot yet be
  // applied. Do not create a null-linked ledger row: the retry after the
  // provider-order mapping is persisted must be the first durable receipt.
  if (event.outcome && !payment) {
    return res.status(503).json({ error: "Payment order mapping is not available yet" });
  }

  if (payment && payment.paymentAccountId !== paymentAccountId) {
    return res.status(400).json({ error: "Payment account mismatch" });
  }

  // One gateway order can have several payment attempts. After a failed attempt the buyer may retry in the same
  // checkout, so a later attempt with a new payment id is accepted for a failed payment (the account, amount and
  // currency checks still apply). Any other payment stays bound to the attempt it recorded.
  if (payment && payment.status !== "failed" && event.providerPaymentId && payment.providerPaymentId && payment.providerPaymentId !== event.providerPaymentId) {
    return res.status(400).json({ error: "Payment identity mismatch" });
  }

  // A valid signature proves who sent the event, not that the captured amount
  // and currency match this local order. Reject mismatches before recording
  // the event so a corrected provider delivery can be processed later.
  if (payment && event.outcome === "paid") {
    if (event.paymentAmount == null || !Number.isFinite(event.paymentAmount)) {
      return res.status(400).json({ error: "Captured payment is missing a valid amount" });
    }
    if (!event.paymentCurrency) {
      return res.status(400).json({ error: "Captured payment is missing currency" });
    }
    if (Math.abs(event.paymentAmount - Number(payment.amount)) > 0.005) {
      return res.status(400).json({ error: "Payment amount mismatch" });
    }
    if (event.paymentCurrency !== payment.currency) {
      return res.status(400).json({ error: "Payment currency mismatch" });
    }
  }

  const { isDuplicate, identityConflict } = await recordWebhookEvent({
    provider: provider.name,
    providerEventId: event.providerEventId,
    eventType: event.eventType,
    payload: event.raw,
    paymentId: payment?.id,
  });
  if (identityConflict) {
    return res.status(409).json({ error: "Webhook event ID conflicts with a previously recorded event" });
  }

  // The webhook ledger write and payment transition are separate operations.
  // A process failure between them leaves a durable event with an unapplied
  // outcome. Re-run the idempotent, payment-row-locked transition for every
  // duplicate with a recognized outcome; terminal states make successful
  // replays no-ops. This also recovers events first received before the local
  // provider-order mapping was persisted.

  if (payment && event.outcome) {
    const outcomeResult = await applyPaymentOutcome(payment.id, event.outcome, {
      providerPaymentId: event.providerPaymentId,
      failureReason: event.failureReason,
      // Razorpay's payment.failed is about one attempt; the order stays open for another card.
      attemptOnly: provider.name === "razorpay" && event.eventType === "payment.failed",
    });
    if (event.outcome === "paid" && "requiresRefund" in outcomeResult && outcomeResult.requiresRefund && outcomeResult.payment) {
      const requestedByUserId = payment.eventTicketOrder?.userId ?? payment.stallBooking?.buyerUserId ?? payment.featuredListing?.payerUserId;
      if (requestedByUserId) {
        await requestRefund({
          paymentId: payment.id,
          reason: "ADMINISTRATIVE",
          reasonNote: outcomeResult.refundReason ?? "Captured payment could not be applied to its original booking or inventory",
          idempotencyKey: `late-payment-compensation:${payment.id}`,
          requestedByUserId,
        });
      } else {
        logCompensationSkipped(payment.id, "inline");
      }
    }
    if (event.outcome === "paid") {
      await ensureLatePaymentCompensation(payment.id);
    }
  }

  return res.status(200).json({ received: true, ...(isDuplicate ? { duplicate: true } : {}) });
}

export default router;
