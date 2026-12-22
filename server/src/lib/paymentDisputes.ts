import type { PaymentDisputeStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { sendOpsAlert } from "./opsAlert";
import { postDisputeLossDebit } from "./organizerLedger";
import type { ProviderDispute } from "./payments/types";

/**
 * Card disputes (chargebacks). The bank takes the money back and the organizer must send evidence in the
 * payment provider's dashboard before a deadline, or the dispute is lost. We record each dispute from the
 * signed provider webhook, tell the organizer and the operator when one opens, and show the open ones on
 * the Payments page. We do not cancel tickets or release stalls on our own: whether to do that for a lost
 * dispute is the organizer's call.
 */

const STATUS_BY_PROVIDER_EVENT: Record<string, PaymentDisputeStatus> = {
  created: "OPEN",
  action_required: "OPEN",
  under_review: "UNDER_REVIEW",
  won: "WON",
  lost: "LOST",
  closed: "CLOSED",
};

/** Higher rank wins, so a late or replayed "created" can't reopen a dispute that was already decided. */
const RANK: Record<PaymentDisputeStatus, number> = { OPEN: 0, UNDER_REVIEW: 1, WON: 2, LOST: 2, CLOSED: 2 };

export function normaliseDisputeStatus(providerStatus: string): PaymentDisputeStatus | null {
  return STATUS_BY_PROVIDER_EVENT[providerStatus] ?? null;
}

export async function organizerIdForPayment(paymentId: string): Promise<string | null> {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: {
      eventTicketOrder: { select: { event: { select: { organizerId: true } } } },
      stallBooking: { select: { exhibition: { select: { organizerId: true } } } },
    },
  });
  return payment?.eventTicketOrder?.event.organizerId ?? payment?.stallBooking?.exhibition.organizerId ?? null;
}

/** Under the payment lock, like a refund, so a refund finishing at the same moment cannot take the same share again. */
async function debitLostDispute(disputeId: string, paymentId: string) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`;
    await postDisputeLossDebit(tx, disputeId);
  });
}

/** Records one dispute event. Safe to call again with the same or an older event. */
export async function recordProviderDispute(input: { paymentId: string; provider: string; dispute: ProviderDispute }): Promise<{ status: PaymentDisputeStatus; isNew: boolean } | null> {
  const status = normaliseDisputeStatus(input.dispute.status);
  if (!status) return null;
  const { dispute } = input;

  const existing = await prisma.paymentDispute.findUnique({ where: { providerDisputeId: dispute.providerDisputeId } });
  if (existing && existing.paymentId !== input.paymentId) return null;
  if (existing) {
    if (RANK[status] < RANK[existing.status]) return { status: existing.status, isNew: false };
    // A decided dispute is final: a replayed "won" after "lost" (or the reverse) must not change the outcome.
    if (RANK[existing.status] === 2 && existing.status !== status) return { status: existing.status, isNew: false };
    await prisma.paymentDispute.update({
      where: { id: existing.id },
      data: {
        status,
        phase: dispute.phase ?? existing.phase,
        respondBy: dispute.respondBy ?? existing.respondBy,
        reasonCode: dispute.reasonCode ?? existing.reasonCode,
      },
    });
    if (status === "LOST") await debitLostDispute(existing.id, input.paymentId);
    return { status, isNew: false };
  }

  let createdId = "";
  try {
    const row = await prisma.paymentDispute.create({
      data: {
        paymentId: input.paymentId,
        provider: input.provider,
        providerDisputeId: dispute.providerDisputeId,
        status,
        phase: dispute.phase,
        amount: dispute.amount,
        currency: dispute.currency,
        reasonCode: dispute.reasonCode,
        respondBy: dispute.respondBy,
      },
    });
    createdId = row.id;
  } catch (error) {
    // Two deliveries of the same dispute raced: the other one created it, so this one is an update.
    if ((error as { code?: string }).code === "P2002") return recordProviderDispute(input);
    throw error;
  }

  if (status === "LOST" && createdId) await debitLostDispute(createdId, input.paymentId);
  await logAudit({ actorUserId: null, action: "paymentDispute.opened", entityType: "Payment", entityId: input.paymentId, metadata: { providerDisputeId: dispute.providerDisputeId, status } });
  const organizerId = await organizerIdForPayment(input.paymentId);
  if (organizerId) {
    await enqueueNotificationIntent({
      eventKey: `payment-dispute:${dispute.providerDisputeId}`,
      idempotencyKey: `payment-dispute:${dispute.providerDisputeId}`,
      eventType: "PAYMENT_DISPUTE_OPENED",
      entityType: "Payment",
      entityId: input.paymentId,
      payload: { organizerId, respondBy: dispute.respondBy ? dispute.respondBy.toISOString().slice(0, 10) : "" },
      actorUserId: null,
    }).catch((error) => console.error(JSON.stringify({ event: "payment_dispute_notice_error", message: String(error) })));
  }
  void sendOpsAlert({
    kind: "payment_dispute",
    key: `payment_dispute:${input.provider}`,
    summary: `A card dispute was opened on a ${input.provider} payment`,
    details: { provider: input.provider, paymentId: input.paymentId, providerDisputeId: dispute.providerDisputeId },
  });
  return { status, isNew: true };
}

export async function listOrganizerDisputes(organizerIds: string[]) {
  const rows = await prisma.paymentDispute.findMany({
    where: {
      status: { in: ["OPEN", "UNDER_REVIEW"] },
      OR: [
        { payment: { eventTicketOrder: { event: { organizerId: { in: organizerIds } } } } },
        { payment: { stallBooking: { exhibition: { organizerId: { in: organizerIds } } } } },
      ],
    },
    orderBy: [{ respondBy: "asc" }, { createdAt: "desc" }],
    take: 100,
    include: {
      payment: {
        select: {
          id: true, amount: true, currency: true,
          eventTicketOrder: { select: { event: { select: { title: true } } } },
          stallBooking: { select: { exhibition: { select: { name: true } } } },
        },
      },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    paymentId: row.paymentId,
    status: row.status,
    phase: row.phase,
    reasonCode: row.reasonCode,
    respondBy: row.respondBy,
    createdAt: row.createdAt,
    amount: row.amount ?? row.payment.amount,
    currency: row.currency ?? row.payment.currency,
    title: row.payment.eventTicketOrder?.event.title ?? row.payment.stallBooking?.exhibition.name ?? "",
  }));
}
