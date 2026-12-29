import { COUNTER_PAYMENT_PROVIDER, isOrganizerHeldMoney } from "./directPaymentConstants";
import { randomUUID } from "crypto";
import { Prisma, type EventCancellation, type EventCancellationItem, type EventCancellationItemKind, type User } from "@prisma/client";
import { prisma } from "./prisma";
import { isPlatformAdmin } from "./access";
import { organizerCan } from "./permissions";
import { lockOrganizerForEntitlement } from "./entitlementService";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { getRefundTotals, requestRefund, RefundError } from "./refundService";
import { endStallSchedules } from "./stallPaymentPlans";
import { logAudit } from "./audit";

/**
 * Cancelling an event, end to end.
 *
 * 1. cancelEvent() runs in one short transaction: it locks the organizer and the
 *    event, re-checks permission under that lock, moves the event (and a linked
 *    exhibition) to cancelled, cancels open ticket holds, releases stall holds,
 *    and writes one EventCancellation row. The unique EventCancellation.eventId
 *    makes a second cancel a 409 instead of a second round of refunds.
 * 2. processEventCancellation() does the slow part outside the request: it lists
 *    every paid payment of the event as an EventCancellationItem and asks
 *    lib/refundService.ts to refund each one. Nothing here moves money itself;
 *    the refund pipeline keeps its own locking, idempotency, audit and
 *    payment/ticket/stall state changes.
 * 3. Notices go to ticket holders, registrants and exhibitors through the
 *    notification outbox (in-app and email). Email delivery needs Resend; when it
 *    is not configured the in-app notice still lands and the email delivery is
 *    recorded as failed, nothing else breaks.
 *
 * The job is picked up straight after the request (kickEventCancellation) and,
 * as a safety net, by the notification worker's tick (runEventCancellationTick),
 * so a crash or a deploy mid-run does not strand it. A lease on the row keeps
 * two runners from working on the same cancellation at once, and every refund
 * uses an idempotency key derived from the item's attempt number, so a rerun
 * after a crash replays the same refund instead of creating another.
 */

const LEASE_MS = 2 * 60_000;
const BATCH_SIZE = 25;
const MAX_FAILURE_ROWS = 50;
const CANCELLABLE_STATUSES = new Set(["PUBLISHED", "PAUSED"]);
const ACTIVE_PARTICIPATION_STATUSES = ["applied", "approved", "stall_pending", "stall_reserved", "payment_pending", "confirmed"] as const;
const SETTLED_PAYMENT_STATUSES = ["paid", "partially_refunded"] as const;

export class EventCancellationError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "FORBIDDEN" | "ALREADY_CANCELLED" | "NOT_CANCELLABLE" | "ARCHIVED" | "NOT_CANCELLED",
    message: string,
    public readonly cancellationId?: string,
  ) {
    super(message);
    this.name = "EventCancellationError";
  }
}

export function eventCancellationErrorStatus(error: EventCancellationError): number {
  switch (error.code) {
    case "NOT_FOUND":
      return 404;
    case "FORBIDDEN":
      return 403;
    default:
      return 409;
  }
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

/**
 * Cancelling refunds money, so it needs both event:update and payment:manage on
 * the owning organizer (owner/admin), or a super admin. Checked under the
 * organizer row lock so a role change cannot race the cancel.
 */
async function assertCanCancelUnderLock(tx: Prisma.TransactionClient, organizerId: string, user: User) {
  await lockOrganizerForEntitlement(tx, organizerId);
  if (isPlatformAdmin(user)) return;
  const membership = await tx.organizerMembership.findFirst({
    where: { organizerId, userId: user.id, status: "active", organizer: { suspended: false } },
    select: { role: true, customPermissions: true },
  });
  if (!membership) throw new EventCancellationError("NOT_FOUND", "Event not found");
  if (!organizerCan(membership, "event:update") || !organizerCan(membership, "payment:manage")) {
    throw new EventCancellationError("FORBIDDEN", "Only an organizer owner or admin can cancel an event, because cancelling refunds payments.");
  }
}

/** Resolves an event the user may see (event:view) without leaking other tenants' events. */
async function loadVisibleEvent(eventId: string, user: User) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, organizerId: true, title: true, status: true, archivedAt: true, exhibition: { select: { id: true } } },
  });
  if (!event) return null;
  if (isPlatformAdmin(user)) return event;
  const membership = await prisma.organizerMembership.findFirst({
    where: { organizerId: event.organizerId, userId: user.id, status: "active", organizer: { suspended: false } },
    select: { role: true, customPermissions: true },
  });
  if (!membership || !organizerCan(membership, "event:view")) return null;
  return { ...event, role: membership.role };
}

async function canSeeMoney(user: User, organizerId: string): Promise<boolean> {
  if (isPlatformAdmin(user)) return true;
  const membership = await prisma.organizerMembership.findFirst({
    where: { organizerId, userId: user.id, status: "active", organizer: { suspended: false } },
    select: { role: true, customPermissions: true },
  });
  return Boolean(membership && organizerCan(membership, "payment:view"));
}

// ---------------------------------------------------------------------------
// Which payments belong to an event
// ---------------------------------------------------------------------------

interface SettledPaymentRow {
  paymentId: string;
  kind: EventCancellationItemKind;
  amount: number;
  refundedAmount: number;
  provider: string | null;
  checkedIn: boolean;
  /** Payment fee the organizer bears on a full refund: only on money ExhibitTix collected for them. */
  organizerFee: number;
}

const organizerFee = (payment: { gatewayFeeAmount: Prisma.Decimal; collectedForOrganizerId: string | null }) =>
  payment.collectedForOrganizerId ? Number(payment.gatewayFeeAmount) : 0;

/** Every payment of this event that still holds money (paid or partly refunded). */
async function listSettledPayments(client: Prisma.TransactionClient | typeof prisma, eventId: string, exhibitionId: string | null): Promise<SettledPaymentRow[]> {
  const [orders, stallBookings] = await Promise.all([
    client.eventTicketOrder.findMany({
      where: { eventId, payment: { status: { in: [...SETTLED_PAYMENT_STATUSES] } } },
      select: {
        paymentId: true,
        payment: { select: { amount: true, refundedAmount: true, provider: true, gatewayFeeAmount: true, collectedForOrganizerId: true } },
        tickets: { where: { status: "USED" }, select: { id: true }, take: 1 },
      },
    }),
    exhibitionId
      ? client.stallBooking.findMany({
          where: { exhibitionId, paymentId: { not: null }, payment: { status: { in: [...SETTLED_PAYMENT_STATUSES] } } },
          select: { paymentId: true, payment: { select: { amount: true, refundedAmount: true, provider: true, gatewayFeeAmount: true, collectedForOrganizerId: true } } },
        })
      : Promise.resolve([]),
  ]);

  const rows: SettledPaymentRow[] = [];
  for (const order of orders) {
    rows.push({
      paymentId: order.paymentId,
      kind: "EVENT_TICKET_ORDER",
      amount: Number(order.payment.amount),
      refundedAmount: Number(order.payment.refundedAmount),
      provider: order.payment.provider,
      checkedIn: order.tickets.length > 0,
      organizerFee: organizerFee(order.payment),
    });
  }
  for (const booking of stallBookings) {
    if (!booking.paymentId || !booking.payment) continue;
    rows.push({
      paymentId: booking.paymentId,
      kind: "STALL_BOOKING",
      amount: Number(booking.payment.amount),
      refundedAmount: Number(booking.payment.refundedAmount),
      provider: booking.payment.provider,
      checkedIn: false,
      organizerFee: organizerFee(booking.payment),
    });
  }
  return rows;
}

// Money paid straight to the organizer (UPI/bank) never passed through a gateway: the organizer returns it.
const isRefundable = (row: SettledPaymentRow) => row.provider !== "free" && !isOrganizerHeldMoney(row.provider) && !row.checkedIn && round2(row.amount - row.refundedAmount) > 0;

// ---------------------------------------------------------------------------
// Preview (what the confirmation dialog shows)
// ---------------------------------------------------------------------------

export interface EventCancellationPreview {
  eventStatus: string;
  canCancel: boolean;
  alreadyCancelled: boolean;
  refunds: {
    orders: number;
    ticketOrders: number;
    stallBookings: number;
    /** Null when the caller cannot see payments (no payment:view). */
    totalAmount: number | null;
    /** Payment fees Razorpay keeps, taken off the organizer's ExhibitTix balance. Null like totalAmount. */
    feeAmount: number | null;
    currency: "INR";
  };
  /** directToOrganizer: paid at the counter, or straight to the organizer's UPI or bank; the organizer returns that money. */
  notRefunded: { checkedIn: number; free: number; directToOrganizer: number };
  /** withoutEmail: tickets sold at the counter to people we have no address for; the organizer has to tell them. */
  notices: { attendees: number; exhibitors: number; withoutEmail: number };
}

async function countAttendeeRecipients(eventId: string): Promise<number> {
  return (await listAttendeeRecipientIds(eventId)).length;
}

export async function listAttendeeRecipientIds(eventId: string | null): Promise<string[]> {
  const [orders, registrations] = await Promise.all([
    eventId ? prisma.eventTicketOrder.findMany({ where: { eventId, status: { in: ["PAID", "REFUNDED"] }, user: { email: { not: { endsWith: ".invalid" } } } }, select: { userId: true }, distinct: ["userId"] }) : Promise.resolve([]),
    eventId ? prisma.eventRegistration.findMany({ where: { eventId, status: { in: ["CONFIRMED", "PENDING"] }, userId: { not: null } }, select: { userId: true }, distinct: ["userId"] }) : Promise.resolve([]),
  ]);
  const ids = new Set<string>();
  for (const row of orders) ids.add(row.userId);
  for (const row of registrations) if (row.userId) ids.add(row.userId);
  return [...ids];
}

export async function previewEventCancellation(eventId: string, user: User): Promise<EventCancellationPreview> {
  const event = await loadVisibleEvent(eventId, user);
  if (!event) throw new EventCancellationError("NOT_FOUND", "Event not found");
  const exhibitionId = event.exhibition?.id ?? null;

  const [payments, attendees, exhibitors, money, withoutEmail] = await Promise.all([
    listSettledPayments(prisma, event.id, exhibitionId),
    countAttendeeRecipients(event.id),
    exhibitionId
      ? prisma.exhibitionExhibitor.count({ where: { exhibitionId, status: { in: [...ACTIVE_PARTICIPATION_STATUSES] } } })
      : Promise.resolve(0),
    canSeeMoney(user, event.organizerId),
    prisma.eventTicket.count({ where: { eventId: event.id, status: { in: ["ACTIVE", "USED"] }, user: { email: { endsWith: ".invalid" } } } }),
  ]);

  const refundable = payments.filter(isRefundable);
  return {
    eventStatus: event.status,
    canCancel: CANCELLABLE_STATUSES.has(event.status) && !event.archivedAt,
    alreadyCancelled: event.status === "CANCELLED",
    refunds: {
      orders: refundable.length,
      ticketOrders: refundable.filter((row) => row.kind !== "STALL_BOOKING").length,
      stallBookings: refundable.filter((row) => row.kind === "STALL_BOOKING").length,
      totalAmount: money ? round2(refundable.reduce((sum, row) => sum + row.amount - row.refundedAmount, 0)) : null,
      // A part already refunded has had its part of the fee charged.
      feeAmount: money ? round2(refundable.reduce((sum, row) => sum + (row.organizerFee * (row.amount - row.refundedAmount)) / row.amount, 0)) : null,
      currency: "INR",
    },
    notRefunded: {
      checkedIn: payments.filter((row) => row.checkedIn).length,
      free: payments.filter((row) => row.provider === "free").length,
      directToOrganizer: payments.filter((row) => isOrganizerHeldMoney(row.provider) && !row.checkedIn).length,
    },
    notices: { attendees, exhibitors, withoutEmail },
  };
}

// ---------------------------------------------------------------------------
// Cancel (the request)
// ---------------------------------------------------------------------------

export async function cancelEvent(params: { eventId: string; user: User; reason?: string }): Promise<EventCancellation> {
  const initial = await prisma.event.findUnique({ where: { id: params.eventId }, select: { id: true, organizerId: true } });
  if (!initial) throw new EventCancellationError("NOT_FOUND", "Event not found");

  const cancellation = await prisma.$transaction(async (tx) => {
    await assertCanCancelUnderLock(tx, initial.organizerId, params.user);

    // Same Event-first lock order as ticket reservation, order creation, check-in
    // and the exhibition lifecycle update, so none of them can run on a stale
    // "still published" read once this commits.
    const lockedRows = await tx.$queryRaw<Array<{ id: string; organizerId: string; status: string; archivedAt: Date | null }>>`
      SELECT /* event-cancel */ "id", "organizerId", "status", "archivedAt" FROM "events" WHERE "id" = ${params.eventId} FOR UPDATE
    `;
    const event = lockedRows[0];
    if (!event || event.organizerId !== initial.organizerId) throw new EventCancellationError("NOT_FOUND", "Event not found");
    if (event.archivedAt) throw new EventCancellationError("ARCHIVED", "This event is archived. Restore it before cancelling.");
    if (event.status === "CANCELLED") {
      const existing = await tx.eventCancellation.findUnique({ where: { eventId: event.id }, select: { id: true } });
      throw new EventCancellationError("ALREADY_CANCELLED", "This event is already cancelled.", existing?.id);
    }
    if (!CANCELLABLE_STATUSES.has(event.status)) {
      throw new EventCancellationError(
        "NOT_CANCELLABLE",
        event.status === "DRAFT"
          ? "A draft event has no sales to cancel. Archive it instead."
          : "A completed event can't be cancelled.",
      );
    }

    const exhibition = await tx.exhibition.findUnique({ where: { eventId: event.id }, select: { id: true } });
    const now = new Date();

    await tx.event.update({ where: { id: event.id }, data: { status: "CANCELLED" } });
    if (exhibition) {
      // Exhibition stays the source of truth for a linked event's status, so it
      // has to say cancelled too, or the next exhibition edit would mirror the
      // event back to published.
      await tx.exhibition.update({ where: { id: exhibition.id }, data: { status: "cancelled" } });
    }

    // Open checkouts: a ticket hold that is cancelled here makes a late payment
    // capture take the existing compensation-refund path in paymentService.ts.
    const cancelledHolds = await tx.eventTicketReservation.updateMany({
      where: { eventId: event.id, status: "ACTIVE" },
      data: { status: "CANCELLED", cancelledAt: now },
    });

    let affectedParticipationIds: string[] = [];
    let releasedStalls = 0;
    if (exhibition) {
      const participations = await tx.exhibitionExhibitor.findMany({
        where: { exhibitionId: exhibition.id, status: { in: [...ACTIVE_PARTICIPATION_STATUSES] } },
        select: { id: true, status: true },
      });
      affectedParticipationIds = participations.map((row) => row.id);
      const unpaidIds = participations.filter((row) => row.status !== "confirmed").map((row) => row.id);
      if (unpaidIds.length > 0) {
        // Held but unpaid stalls go back; a payment captured later for one of
        // them finds its stall no longer reserved and is refunded automatically.
        const released = await tx.stall.updateMany({
          where: { exhibitionId: exhibition.id, status: "reserved", exhibitionExhibitorId: { in: unpaidIds } },
          data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
        });
        releasedStalls = released.count;
        await tx.exhibitionExhibitor.updateMany({
          where: { id: { in: unpaidIds }, status: { in: ACTIVE_PARTICIPATION_STATUSES.filter((status) => status !== "confirmed") } },
          data: { status: "cancelled" },
        });
      }
      // Nobody pays the rest of a plan for an event that is off. What they paid goes back like any stall payment.
      await endStallSchedules(tx, { stall: { is: { exhibitionId: exhibition.id } } });
      // Confirmed (paid) participations are released by the refund pipeline when
      // their refund succeeds, exactly like a manual stall refund.
    }

    const created = await tx.eventCancellation.create({
      data: {
        eventId: event.id,
        organizerId: event.organizerId,
        requestedByUserId: params.user.id,
        reason: params.reason?.trim() || null,
        affectedParticipationIds,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: params.user.id,
        action: "event.cancelled",
        entityType: "Event",
        entityId: event.id,
        metadata: {
          cancellationId: created.id,
          statusBefore: event.status,
          exhibitionId: exhibition?.id ?? null,
          cancelledTicketHolds: cancelledHolds.count,
          releasedStallHolds: releasedStalls,
          affectedParticipations: affectedParticipationIds.length,
          reason: created.reason,
        },
      },
    });

    return created;
  });

  return cancellation;
}

// ---------------------------------------------------------------------------
// The background job
// ---------------------------------------------------------------------------

async function claimLease(cancellationId: string, owner: string): Promise<EventCancellation | null> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "event_cancellations"
       SET "leaseOwner" = ${owner},
           "leaseUntil" = NOW() + (${LEASE_MS} * INTERVAL '1 millisecond'),
           "status" = 'RUNNING',
           "runCount" = "runCount" + 1,
           "updatedAt" = NOW()
     WHERE "id" = ${cancellationId}
       AND "status" IN ('QUEUED', 'RUNNING')
       AND ("leaseUntil" IS NULL OR "leaseUntil" < NOW() OR "leaseOwner" = ${owner})
     RETURNING "id"
  `;
  if (rows.length === 0) return null;
  return prisma.eventCancellation.findUnique({ where: { id: cancellationId } });
}

async function renewLease(cancellationId: string, owner: string): Promise<boolean> {
  const renewed = await prisma.$executeRaw`
    UPDATE "event_cancellations"
       SET "leaseUntil" = NOW() + (${LEASE_MS} * INTERVAL '1 millisecond'), "updatedAt" = NOW()
     WHERE "id" = ${cancellationId} AND "leaseOwner" = ${owner}
  `;
  return renewed > 0;
}

async function enumerateItems(cancellation: EventCancellation): Promise<void> {
  const exhibition = await prisma.exhibition.findUnique({ where: { eventId: cancellation.eventId }, select: { id: true } });
  const payments = await listSettledPayments(prisma, cancellation.eventId, exhibition?.id ?? null);
  if (payments.length === 0) return;
  // Re-run on every pass so a payment captured during the cancel (and refunded
  // by the late-capture compensation path) still shows up in the organizer's
  // counts. skipDuplicates keeps each payment to one item.
  await prisma.eventCancellationItem.createMany({
    data: payments.map((row) => ({
      cancellationId: cancellation.id,
      paymentId: row.paymentId,
      kind: row.kind,
      amount: round2(row.amount - row.refundedAmount),
    })),
    skipDuplicates: true,
  });
}

async function processItem(cancellation: EventCancellation, item: EventCancellationItem): Promise<void> {
  const payment = await prisma.payment.findUnique({
    where: { id: item.paymentId },
    select: {
      id: true,
      provider: true,
      status: true,
      eventTicketOrder: { select: { tickets: { where: { status: "USED" }, select: { id: true }, take: 1 } } },
    },
  });
  if (!payment) {
    await prisma.eventCancellationItem.update({ where: { id: item.id }, data: { status: "FAILED", failureReason: "Payment record not found" } });
    return;
  }
  if (payment.provider === "free") {
    await prisma.eventCancellationItem.update({ where: { id: item.id }, data: { status: "SKIPPED", failureReason: "Free order: no money to return" } });
    return;
  }
  if (isOrganizerHeldMoney(payment.provider)) {
    await prisma.eventCancellationItem.update({ where: { id: item.id }, data: { status: "SKIPPED", failureReason: `${payment.provider === COUNTER_PAYMENT_PROVIDER ? "Paid at your counter" : "Paid directly to the organizer by UPI or bank"}: return this money yourself, then mark it refunded from Payments.` } });
    return;
  }
  if ((payment.eventTicketOrder?.tickets.length ?? 0) > 0) {
    await prisma.eventCancellationItem.update({
      where: { id: item.id },
      data: { status: "SKIPPED", failureReason: "Ticket was already checked in, so it is not refunded automatically. Refund it from Payments if you decide to." },
    });
    return;
  }

  // The refund pipeline is idempotent per (payment, key). The key carries the
  // attempt number, so a rerun after a crash replays the same refund, while an
  // organizer's explicit retry (attempts already bumped) starts a fresh one.
  const attempt = item.attempts + 1;
  const idempotencyKey = `event-cancel:${cancellation.id}:${attempt}`;

  const totals = await getRefundTotals(payment.id);
  if (!(totals.refundableAmount > 0.005)) {
    // Fully refunded, or a refund is already in flight (for example the
    // late-capture compensation, or an organizer refunding by hand). Point the
    // item at that refund instead of trying to refund twice.
    const existing = await prisma.refund.findFirst({
      where: { paymentId: payment.id, status: { in: ["REQUESTED", "PROCESSING", "SUCCEEDED"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    await prisma.eventCancellationItem.update({
      where: { id: item.id },
      data: existing
        ? { status: "REFUND_REQUESTED", refundId: existing.id, failureReason: null }
        : { status: "SKIPPED", failureReason: "Nothing left to refund on this payment" },
    });
    return;
  }

  try {
    const { refund } = await requestRefund({
      paymentId: payment.id,
      reason: "EVENT_CANCELLED",
      reasonNote: cancellation.reason ? `Event cancelled: ${cancellation.reason}`.slice(0, 500) : "Event cancelled by the organizer",
      idempotencyKey,
      requestedByUserId: cancellation.requestedByUserId,
    });
    await prisma.eventCancellationItem.update({
      where: { id: item.id },
      data: {
        refundId: refund.id,
        attempts: attempt,
        status: refund.status === "FAILED" ? "FAILED" : "REFUND_REQUESTED",
        failureReason: refund.status === "FAILED" ? refund.failureReason ?? "The payment provider rejected the refund" : null,
      },
    });
  } catch (error) {
    const message = error instanceof RefundError ? error.message : "Unexpected error while requesting the refund";
    if (!(error instanceof RefundError)) {
      console.error(JSON.stringify({ event: "event_cancellation_refund_error", cancellationId: cancellation.id, paymentId: payment.id, message: error instanceof Error ? error.message : String(error) }));
    }
    const skipped = error instanceof RefundError && error.code === "FREE_PAYMENT";
    await prisma.eventCancellationItem.update({
      where: { id: item.id },
      data: { status: skipped ? "SKIPPED" : "FAILED", attempts: attempt, failureReason: message },
    });
  }
}

async function queueNotices(cancellation: EventCancellation): Promise<void> {
  if (cancellation.noticesQueuedAt) return;
  const event = await prisma.event.findUnique({
    where: { id: cancellation.eventId },
    select: { id: true, title: true, startDate: true, exhibition: { select: { id: true } } },
  });
  if (!event) return;
  const exhibitionId = event.exhibition?.id ?? null;
  const attendeeIds = await listAttendeeRecipientIds(event.id);
  const payloadBase = {
    eventId: event.id,
    eventTitle: event.title,
    startDate: event.startDate ? event.startDate.toISOString().slice(0, 10) : null,
    reason: cancellation.reason,
  };

  for (const userId of attendeeIds) {
    await enqueueNotificationIntent({
      eventKey: `event-cancelled:${event.id}:attendee:${userId}`,
      idempotencyKey: `event-cancelled:${event.id}:attendee:${userId}`,
      eventType: "EVENT_CANCELLED_ATTENDEE",
      entityType: "Event",
      entityId: event.id,
      payload: { ...payloadBase, userId },
      actorUserId: cancellation.requestedByUserId,
    });
  }

  const participationIds = Array.isArray(cancellation.affectedParticipationIds)
    ? (cancellation.affectedParticipationIds as unknown[]).filter((id): id is string => typeof id === "string")
    : [];
  for (const participationId of participationIds) {
    await enqueueNotificationIntent({
      eventKey: `event-cancelled:${event.id}:exhibitor:${participationId}`,
      idempotencyKey: `event-cancelled:${event.id}:exhibitor:${participationId}`,
      eventType: "EVENT_CANCELLED_EXHIBITOR",
      entityType: "ExhibitionExhibitor",
      entityId: participationId,
      payload: { ...payloadBase, exhibitionId },
      actorUserId: cancellation.requestedByUserId,
    });
  }

  await prisma.eventCancellation.update({ where: { id: cancellation.id }, data: { noticesQueuedAt: new Date() } });
  await logAudit({
    actorUserId: cancellation.requestedByUserId,
    action: "event.cancellation_notices_queued",
    entityType: "Event",
    entityId: event.id,
    metadata: { cancellationId: cancellation.id, attendees: attendeeIds.length, exhibitors: participationIds.length },
  });
}

export interface ProcessResult {
  ran: boolean;
  completed: boolean;
}

/** Runs (or resumes) one cancellation's refunds and notices. Safe to call concurrently. */
export async function processEventCancellation(cancellationId: string, owner = `cancel-${randomUUID()}`): Promise<ProcessResult> {
  const cancellation = await claimLease(cancellationId, owner);
  if (!cancellation) return { ran: false, completed: false };

  try {
    await enumerateItems(cancellation);
    await queueNotices(cancellation);

    for (;;) {
      const batch = await prisma.eventCancellationItem.findMany({
        where: { cancellationId, status: "PENDING" },
        orderBy: { createdAt: "asc" },
        take: BATCH_SIZE,
      });
      if (batch.length === 0) break;
      for (const item of batch) {
        await processItem(cancellation, item);
      }
      if (!(await renewLease(cancellationId, owner))) return { ran: true, completed: false };
    }

    // Pick up anything captured while the batches ran.
    await enumerateItems(cancellation);
    const stillPending = await prisma.eventCancellationItem.count({ where: { cancellationId, status: "PENDING" } });
    if (stillPending > 0) {
      await prisma.eventCancellation.updateMany({ where: { id: cancellationId, leaseOwner: owner }, data: { leaseUntil: null, leaseOwner: null } });
      return { ran: true, completed: false };
    }

    await prisma.eventCancellation.updateMany({
      where: { id: cancellationId, leaseOwner: owner },
      data: { status: "COMPLETED", completedAt: new Date(), leaseOwner: null, leaseUntil: null, lastError: null },
    });
    const counts = await summarizeItems(cancellationId);
    await logAudit({
      actorUserId: cancellation.requestedByUserId,
      action: "event.cancellation_refunds_requested",
      entityType: "Event",
      entityId: cancellation.eventId,
      metadata: { cancellationId, ...counts.counts },
    });
    return { ran: true, completed: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ event: "event_cancellation_run_failed", cancellationId, message }));
    // Keep it RUNNING with an expired lease so the worker tick resumes it.
    await prisma.eventCancellation.updateMany({
      where: { id: cancellationId, leaseOwner: owner },
      data: { lastError: message.slice(0, 500), leaseOwner: null, leaseUntil: null },
    });
    return { ran: true, completed: false };
  }
}

/** Starts the job without holding the HTTP request open. Errors are logged, never thrown. */
export function kickEventCancellation(cancellationId: string): void {
  setImmediate(() => {
    processEventCancellation(cancellationId).catch((error) => {
      console.error(JSON.stringify({ event: "event_cancellation_kick_failed", cancellationId, message: error instanceof Error ? error.message : String(error) }));
    });
  });
}

/** Worker safety net: resumes queued jobs and ones whose runner died. */
export async function runEventCancellationTick(owner: string, limit = 5): Promise<number> {
  const due = await prisma.eventCancellation.findMany({
    where: { status: { in: ["QUEUED", "RUNNING"] }, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }] },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: { id: true },
  });
  let ran = 0;
  for (const row of due) {
    const result = await processEventCancellation(row.id, owner);
    if (result.ran) ran += 1;
  }
  return ran;
}

// ---------------------------------------------------------------------------
// Status and retry (what the organizer sees after cancelling)
// ---------------------------------------------------------------------------

type EffectiveStatus = "queued" | "pending" | "refunded" | "failed" | "skipped";

async function loadItemsWithRefunds(cancellationId: string) {
  const items = await prisma.eventCancellationItem.findMany({
    where: { cancellationId },
    orderBy: { createdAt: "asc" },
    select: { id: true, paymentId: true, kind: true, amount: true, status: true, refundId: true, failureReason: true, attempts: true, updatedAt: true },
  });
  const refundIds = items.map((item) => item.refundId).filter((id): id is string => Boolean(id));
  const refunds = refundIds.length
    ? await prisma.refund.findMany({ where: { id: { in: refundIds } }, select: { id: true, status: true, amount: true, failureReason: true } })
    : [];
  const refundById = new Map(refunds.map((refund) => [refund.id, refund]));
  return items.map((item) => {
    const refund = item.refundId ? refundById.get(item.refundId) : undefined;
    let effective: EffectiveStatus;
    let reason = item.failureReason;
    if (item.status === "PENDING") effective = "queued";
    else if (item.status === "SKIPPED") effective = "skipped";
    else if (item.status === "FAILED") effective = "failed";
    else if (refund?.status === "SUCCEEDED") effective = "refunded";
    else if (refund?.status === "FAILED") {
      effective = "failed";
      reason = refund.failureReason ?? reason ?? "The payment provider reported the refund as failed";
    } else effective = "pending";
    return { ...item, amount: Number(refund?.amount ?? item.amount), effective, reason };
  });
}

async function summarizeItems(cancellationId: string) {
  const items = await loadItemsWithRefunds(cancellationId);
  const counts: Record<EffectiveStatus, number> & { total: number } = { total: items.length, queued: 0, pending: 0, refunded: 0, failed: 0, skipped: 0 };
  const amounts: Record<Exclude<EffectiveStatus, "skipped">, number> = { queued: 0, pending: 0, refunded: 0, failed: 0 };
  for (const item of items) {
    counts[item.effective] += 1;
    if (item.effective !== "skipped") amounts[item.effective] = round2(amounts[item.effective] + item.amount);
  }
  return { items, counts, amounts };
}

export interface EventCancellationStatusView {
  id: string;
  status: "QUEUED" | "RUNNING" | "COMPLETED";
  createdAt: Date;
  completedAt: Date | null;
  reason: string | null;
  noticesQueued: boolean;
  lastError: string | null;
  counts: { total: number; queued: number; pending: number; refunded: number; failed: number; skipped: number };
  /** Null when the caller cannot see payments. */
  amounts: { queued: number; pending: number; refunded: number; failed: number } | null;
  issues: Array<{ itemId: string; kind: EventCancellationItemKind; status: "failed" | "skipped"; reason: string | null; amount: number | null; paymentId: string | null }>;
  canRetry: boolean;
}

export async function getEventCancellationStatus(eventId: string, user: User): Promise<EventCancellationStatusView | null> {
  const event = await loadVisibleEvent(eventId, user);
  if (!event) throw new EventCancellationError("NOT_FOUND", "Event not found");
  const cancellation = await prisma.eventCancellation.findUnique({ where: { eventId: event.id } });
  if (!cancellation) return null;
  const money = await canSeeMoney(user, event.organizerId);
  const { items, counts, amounts } = await summarizeItems(cancellation.id);
  const issues = items
    .filter((item) => item.effective === "failed" || item.effective === "skipped")
    .sort((a, b) => (a.effective === b.effective ? 0 : a.effective === "failed" ? -1 : 1))
    .slice(0, MAX_FAILURE_ROWS)
    .map((item) => ({
      itemId: item.id,
      kind: item.kind,
      status: item.effective as "failed" | "skipped",
      reason: item.reason,
      amount: money ? item.amount : null,
      paymentId: money ? item.paymentId : null,
    }));
  return {
    id: cancellation.id,
    status: cancellation.status,
    createdAt: cancellation.createdAt,
    completedAt: cancellation.completedAt,
    reason: cancellation.reason,
    noticesQueued: Boolean(cancellation.noticesQueuedAt),
    lastError: cancellation.lastError,
    counts,
    amounts: money ? amounts : null,
    issues,
    canRetry: counts.failed > 0 && cancellation.status === "COMPLETED",
  };
}

/** Puts failed refunds back in the queue. Same permission as cancelling. */
export async function retryFailedCancellationRefunds(eventId: string, user: User): Promise<{ cancellationId: string; requeued: number }> {
  const initial = await prisma.event.findUnique({ where: { id: eventId }, select: { id: true, organizerId: true } });
  if (!initial) throw new EventCancellationError("NOT_FOUND", "Event not found");

  const result = await prisma.$transaction(async (tx) => {
    await assertCanCancelUnderLock(tx, initial.organizerId, user);
    const locked = await tx.$queryRaw<Array<{ id: string; status: string; leaseUntil: Date | null }>>`
      SELECT "id", "status", "leaseUntil" FROM "event_cancellations" WHERE "eventId" = ${initial.id} FOR UPDATE
    `;
    const cancellation = locked[0];
    if (!cancellation) throw new EventCancellationError("NOT_CANCELLED", "This event has not been cancelled.");
    if (cancellation.status !== "COMPLETED") {
      throw new EventCancellationError("NOT_CANCELLABLE", "Refunds for this event are still being processed. Try again when they finish.", cancellation.id);
    }

    const failedItems = await tx.eventCancellationItem.findMany({
      where: { cancellationId: cancellation.id, status: { in: ["FAILED", "REFUND_REQUESTED"] } },
      select: { id: true, status: true, refundId: true },
    });
    const refundIds = failedItems.map((item) => item.refundId).filter((id): id is string => Boolean(id));
    const failedRefundIds = new Set(
      (refundIds.length ? await tx.refund.findMany({ where: { id: { in: refundIds }, status: "FAILED" }, select: { id: true } }) : []).map((row) => row.id),
    );
    const retryIds = failedItems
      .filter((item) => item.status === "FAILED" || (item.refundId && failedRefundIds.has(item.refundId)))
      .map((item) => item.id);
    if (retryIds.length === 0) return { cancellationId: cancellation.id, requeued: 0 };

    // A failed attempt already counted itself in `attempts`, so the next run uses
    // a fresh idempotency key for these items.
    await tx.eventCancellationItem.updateMany({ where: { id: { in: retryIds } }, data: { status: "PENDING", failureReason: null } });
    await tx.eventCancellation.update({ where: { id: cancellation.id }, data: { status: "QUEUED", completedAt: null, leaseOwner: null, leaseUntil: null } });
    await tx.auditLog.create({
      data: {
        actorUserId: user.id,
        action: "event.cancellation_refunds_retried",
        entityType: "Event",
        entityId: initial.id,
        metadata: { cancellationId: cancellation.id, requeued: retryIds.length },
      },
    });
    return { cancellationId: cancellation.id, requeued: retryIds.length };
  });

  return result;
}
