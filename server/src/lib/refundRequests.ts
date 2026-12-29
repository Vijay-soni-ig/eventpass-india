import { z } from "zod";
import type { Prisma, RefundRequest, User } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { ownTickets } from "./unprovenEmail";
import { exhibitorBusinessIdsWithPermission } from "./access";
import { eventHasEnded } from "./eventLifecycle";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { RefundError, requestRefund } from "./refundService";
import { LIVE_STALL_BOOKING } from "./stallPaymentPlans";
import { paymentsOfSamePlan } from "./stallPlanRelease";
import { refundWindowClosedMessage, refundWindowOf } from "./refundWindow";

/**
 * Refund requests: a visitor who can't attend asks to cancel one paid ticket, or an exhibitor who
 * pulls out asks to cancel a paid stall. The organizer (who owns the money and the refund policy)
 * approves or declines. Approving runs the normal refund pipeline (lib/refundService.ts); this file
 * only holds the request itself. Nothing here moves money.
 */

export class RefundRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "RefundRequestError";
  }
}

export const createRefundRequestSchema = z
  .object({
    eventTicketId: z.string().uuid().optional(),
    participationId: z.string().uuid().optional(),
    reason: z.string().trim().min(5, "Tell the organizer why in a few words").max(1000),
  })
  .refine((value) => Boolean(value.eventTicketId) !== Boolean(value.participationId), {
    message: "Choose either a ticket or a stall booking",
  });

export const decideRefundRequestSchema = z.object({
  decision: z.enum(["APPROVE", "DECLINE"]),
  note: z.string().trim().max(1000).optional(),
});

const REFUNDABLE_PAYMENT_STATUSES = new Set(["paid", "partially_refunded"]);

function assertRefundablePayment(payment: { status: string; provider: string | null; amount: Prisma.Decimal | number | string }) {
  if (!REFUNDABLE_PAYMENT_STATUSES.has(payment.status) || payment.provider === "free" || Number(payment.amount) <= 0) {
    throw new RefundRequestError(409, "Only a paid booking can be refunded");
  }
}

/** Refuses a new request once the organizer's cutoff has passed. The organizer can still refund by hand. */
export function assertRefundWindowOpen(event: { startDate: Date | null; startTime: string | null; timezone: string | null; refundCutoffHours: number | null }, now: Date = new Date()) {
  const window = refundWindowOf(event, now);
  if (window.enforced && !window.open && window.closesAt) throw new RefundRequestError(409, refundWindowClosedMessage(window.closesAt, event.timezone));
}

export async function createRefundRequest(user: User, input: z.infer<typeof createRefundRequestSchema>): Promise<RefundRequest> {
  let paymentId: string;
  let organizerId: string;
  let kind: "TICKET" | "STALL";
  let eventTicketId: string | null = null;
  let label: string;

  if (input.eventTicketId) {
    const ticket = await prisma.eventTicket.findFirst({
      where: { id: input.eventTicketId, userId: user.id, ...ownTickets(user) },
      include: { event: true, eventTicketOrder: { include: { payment: true } } },
    });
    if (!ticket) throw new RefundRequestError(404, "Ticket not found");
    if (ticket.status !== "ACTIVE") throw new RefundRequestError(409, "Only a valid ticket can be refunded");
    if (ticket.checkedInAt) throw new RefundRequestError(409, "A ticket that has been used can't be refunded");
    if (ticket.event.status === "CANCELLED") throw new RefundRequestError(409, "This event was cancelled; you are being refunded automatically");
    if (eventHasEnded(ticket.event)) throw new RefundRequestError(409, "This event has already ended");
    assertRefundWindowOpen(ticket.event);
    assertRefundablePayment(ticket.eventTicketOrder.payment);
    paymentId = ticket.eventTicketOrder.paymentId;
    organizerId = ticket.event.organizerId;
    kind = "TICKET";
    eventTicketId = ticket.id;
    label = ticket.event.title;
  } else {
    const businessIds = await exhibitorBusinessIdsWithPermission(user, "exhibitionExhibitor:manage");
    const participation = businessIds.length
      ? await prisma.exhibitionExhibitor.findFirst({
          where: { id: input.participationId!, exhibitorBusinessId: { in: businessIds } },
          include: { exhibition: true, stallBookings: { where: LIVE_STALL_BOOKING, include: { payment: true }, orderBy: { createdAt: "desc" } } },
        })
      : null;
    if (!participation) throw new RefundRequestError(404, "Participation not found");
    if (participation.exhibition.status === "cancelled") throw new RefundRequestError(409, "This event was cancelled; you are being refunded automatically");
    if (eventHasEnded(participation.exhibition)) throw new RefundRequestError(409, "This event has already ended");
    if (participation.exhibition.eventId) {
      const linked = await prisma.event.findUnique({ where: { id: participation.exhibition.eventId }, select: { startDate: true, startTime: true, timezone: true, refundCutoffHours: true } });
      if (linked) assertRefundWindowOpen(linked);
    }
    const booking = participation.stallBookings.find((row) => row.payment && REFUNDABLE_PAYMENT_STATUSES.has(row.payment.status));
    if (!booking?.payment) throw new RefundRequestError(409, "There is no paid stall to refund");
    assertRefundablePayment(booking.payment);
    paymentId = booking.payment.id;
    organizerId = participation.exhibition.organizerId;
    kind = "STALL";
    label = participation.exhibition.name;
  }

  const request = await prisma.$transaction(async (tx) => {
    // Serialize requests on one payment so two clicks can't open two pending requests.
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`;
    const pending = await tx.refundRequest.findFirst({
      where: { paymentId, status: "PENDING", ...(eventTicketId ? { eventTicketId } : {}) },
      select: { id: true },
    });
    if (pending) throw new RefundRequestError(409, "You already have a refund request waiting for the organizer");
    return tx.refundRequest.create({
      data: { paymentId, eventTicketId, kind, organizerId, requesterUserId: user.id, reason: input.reason },
    });
  });

  await logAudit({
    actorUserId: user.id,
    action: "refundRequest.created",
    entityType: "RefundRequest",
    entityId: request.id,
    metadata: { kind, paymentId, eventTicketId, organizerId },
  });
  await enqueueNotificationIntent({
    eventKey: `refund-requested:${request.id}`,
    idempotencyKey: `refund-requested:${request.id}`,
    eventType: "REFUND_REQUESTED",
    entityType: "RefundRequest",
    entityId: request.id,
    payload: { organizerId, eventTitle: label, kind },
    actorUserId: user.id,
  }).catch((error) => console.error(JSON.stringify({ event: "refund_request_notice_error", message: String(error) })));
  return request;
}

/**
 * The refund an approved request starts. A stall on a payment plan was paid in parts, and giving the stall back returns
 * all of them. Each part has its own key, so approving again after a failure carries on where it stopped.
 */
export async function refundApprovedRequest(request: RefundRequest, requestedByUserId: string, authorize?: Parameters<typeof requestRefund>[1]) {
  const payments = request.eventTicketId ? [request.paymentId] : await paymentsOfSamePlan(request.paymentId);
  let first: Awaited<ReturnType<typeof requestRefund>> | null = null;
  for (const paymentId of payments) {
    try {
      const result = await requestRefund({
        paymentId, reason: "CUSTOMER_REQUEST", reasonNote: request.reason.slice(0, 1000), idempotencyKey: `refund-request-${request.id}`,
        requestedByUserId, eventTicketId: request.eventTicketId ?? undefined,
      }, authorize);
      first ??= result;
    } catch (error) {
      // One part was returned by hand already: the others still go back.
      if (payments.length > 1 && error instanceof RefundError && (error.code === "PAYMENT_NOT_REFUNDABLE" || error.code === "EXCEEDS_REMAINING")) continue;
      throw error;
    }
  }
  if (!first) throw new RefundError("PAYMENT_NOT_REFUNDABLE", "Every payment for this stall has already been returned");
  return first;
}

/** What approving a request returns: every part still held for a stall on a payment plan, else null (the payment's own amount). */
async function planAmounts(paymentIds: string[]): Promise<Map<string, number>> {
  const amounts = new Map<string, number>();
  const bookings = await prisma.stallBooking.findMany({ where: { paymentId: { in: paymentIds }, instalmentId: { not: null } }, select: { paymentId: true } });
  for (const { paymentId } of bookings) {
    const payments = await prisma.payment.findMany({ where: { id: { in: await paymentsOfSamePlan(paymentId!) } }, select: { amount: true, refundedAmount: true } });
    amounts.set(paymentId!, payments.reduce((sum, row) => sum + Math.round((Number(row.amount) - Number(row.refundedAmount)) * 100), 0) / 100);
  }
  return amounts;
}

export async function listMyRefundRequests(user: User) {
  const rows = await prisma.refundRequest.findMany({
    where: { requesterUserId: user.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true, kind: true, eventTicketId: true, status: true, reason: true, decisionNote: true, createdAt: true, decidedAt: true,
      payment: { select: { stallBooking: { select: { exhibitionExhibitorId: true } } } },
    },
  });
  return rows.map(({ payment, ...row }) => ({ ...row, participationId: payment.stallBooking?.exhibitionExhibitorId ?? null }));
}

export async function withdrawRefundRequest(user: User, id: string): Promise<void> {
  const result = await prisma.refundRequest.updateMany({
    where: { id, requesterUserId: user.id, status: "PENDING" },
    data: { status: "WITHDRAWN", decidedAt: new Date() },
  });
  if (result.count === 0) throw new RefundRequestError(404, "Pending request not found");
  await logAudit({ actorUserId: user.id, action: "refundRequest.withdrawn", entityType: "RefundRequest", entityId: id, metadata: {} });
}

export async function listOrganizerRefundRequests(organizerIds: string[], status?: string) {
  const rows = await prisma.refundRequest.findMany({
    where: { organizerId: { in: organizerIds }, ...(status && ["PENDING", "APPROVED", "DECLINED", "WITHDRAWN"].includes(status) ? { status: status as RefundRequest["status"] } : {}) },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 200,
    include: {
      requester: { select: { fullName: true, email: true } },
      payment: {
        select: {
          id: true, amount: true, currency: true, gatewayFeeAmount: true, collectedForOrganizerId: true,
          eventTicketOrder: { select: { event: { select: { title: true } } } },
          stallBooking: { select: { exhibition: { select: { name: true } }, stall: { select: { code: true } } } },
        },
      },
      eventTicket: { select: { attendeeName: true, eventTicketType: { select: { name: true } } } },
    },
  });
  const plans = await planAmounts(rows.filter((row) => row.kind === "STALL").map((row) => row.paymentId));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    reason: row.reason,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    requesterName: row.requester.fullName,
    requesterEmail: row.requester.email,
    paymentId: row.paymentId,
    amount: (row.status === "PENDING" ? plans.get(row.paymentId) : undefined) ?? row.payment.amount,
    currency: row.payment.currency,
    gatewayFeeAmount: row.payment.gatewayFeeAmount,
    collectedForOrganizerId: row.payment.collectedForOrganizerId,
    title: row.payment.eventTicketOrder?.event.title ?? row.payment.stallBooking?.exhibition.name ?? "",
    item: row.kind === "TICKET" ? `${row.eventTicket?.eventTicketType.name ?? "Ticket"} for ${row.eventTicket?.attendeeName ?? ""}`.trim() : `Stall ${row.payment.stallBooking?.stall?.code ?? ""}`.trim(),
  }));
}

/** Loads a request the organizer is allowed to decide; the caller still re-checks permission inside the refund transaction. */
export async function loadDecidableRequest(id: string, organizerIds: string[]) {
  const request = await prisma.refundRequest.findFirst({ where: { id, organizerId: { in: organizerIds } } });
  if (!request) throw new RefundRequestError(404, "Refund request not found");
  if (request.status !== "PENDING") throw new RefundRequestError(409, `This request was already ${request.status.toLowerCase()}`);
  return request;
}

/** Marks the request approved before the refund starts, so two organizers can't both act on it. Returns false if someone else did. */
export async function claimApproval(id: string, decidedByUserId: string): Promise<boolean> {
  const result = await prisma.refundRequest.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "APPROVED", decidedByUserId, decidedAt: new Date() },
  });
  return result.count === 1;
}

export async function claimDecline(id: string): Promise<boolean> {
  const result = await prisma.refundRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "DECLINED", decidedAt: new Date() } });
  return result.count === 1;
}

export async function releaseApproval(id: string): Promise<void> {
  await prisma.refundRequest.updateMany({ where: { id, status: "APPROVED", refundId: null }, data: { status: "PENDING", decidedByUserId: null, decidedAt: null } });
}

export async function recordDecision(request: RefundRequest, input: { decidedByUserId: string; approved: boolean; note?: string; refundId?: string }) {
  await prisma.refundRequest.update({
    where: { id: request.id },
    data: input.approved
      ? { refundId: input.refundId ?? null, decisionNote: input.note ?? null }
      : { decisionNote: input.note ?? null, decidedByUserId: input.decidedByUserId },
  });
  await logAudit({
    actorUserId: input.decidedByUserId,
    action: input.approved ? "refundRequest.approved" : "refundRequest.declined",
    entityType: "RefundRequest",
    entityId: request.id,
    metadata: { paymentId: request.paymentId, refundId: input.refundId ?? null },
  });
  await enqueueNotificationIntent({
    eventKey: `refund-request-decided:${request.id}`,
    idempotencyKey: `refund-request-decided:${request.id}`,
    eventType: "REFUND_REQUEST_DECIDED",
    entityType: "RefundRequest",
    entityId: request.id,
    payload: { userId: request.requesterUserId, approved: input.approved, note: input.note ?? "", kind: request.kind },
    actorUserId: input.decidedByUserId,
  }).catch((error) => console.error(JSON.stringify({ event: "refund_request_notice_error", message: String(error) })));
}
