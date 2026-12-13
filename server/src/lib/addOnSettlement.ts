import type { Prisma } from "@prisma/client";

/**
 * Add-ons (pricing v2): what paid add-ons add to an organizer's limits, and
 * settling an add-on payment. Kept apart from addOns.ts so paymentService.ts,
 * refundService.ts and entitlementService.ts can use it without an import cycle.
 */

type Db = Pick<Prisma.TransactionClient, "addOnPurchase">;

/** A paid add-on counts until it is refunded or its plan period ends. */
export function liveAddOnWhere(organizerId: string, now: Date): Prisma.AddOnPurchaseWhereInput {
  return { organizerId, status: "paid", OR: [{ validUntil: null }, { validUntil: { gt: now } }] };
}

export interface AddOnExtras {
  /** Extra stalls and exhibitors. */
  stalls: number;
  seats: number;
  events: number;
  /** All extra attendees bought, across events (raises the organizer-wide visitor limit too). */
  attendees: number;
}

/** What the organizer's live add-ons add to the plan's organizer-wide limits. */
export async function addOnExtras(db: Db, organizerId: string, now = new Date()): Promise<AddOnExtras> {
  const rows = await db.addOnPurchase.groupBy({ by: ["kind"], where: liveAddOnWhere(organizerId, now), _sum: { quantityAdded: true } });
  const sum = (kind: string) => rows.find((r) => r.kind === kind)?._sum.quantityAdded ?? 0;
  return { stalls: sum("STALLS"), seats: sum("SEAT"), events: sum("ANNUAL_EVENT"), attendees: sum("ATTENDEES") };
}

/** Extra attendees bought for one event. */
export async function eventAttendeeExtras(db: Db, organizerId: string, eventId: string, now = new Date()): Promise<number> {
  const row = await db.addOnPurchase.aggregate({ where: { ...liveAddOnWhere(organizerId, now), kind: "ATTENDEES", eventId }, _sum: { quantityAdded: true } });
  return row._sum.quantityAdded ?? 0;
}

const plus = (limit: number | null, extra: number) => (limit === null ? null : limit + extra);

/** The plan's limits with the organizer's live add-ons added. Unlimited (null) stays unlimited. */
export function withAddOns<T extends { eventLimit: number | null; visitorLimit: number | null; exhibitorLimit: number | null; stallLimit: number | null; teamMemberLimit: number | null }>(plan: T, extras: AddOnExtras): T {
  return {
    ...plan,
    eventLimit: plus(plan.eventLimit, extras.events),
    visitorLimit: plus(plan.visitorLimit, extras.attendees),
    exhibitorLimit: plus(plan.exhibitorLimit, extras.stalls),
    stallLimit: plus(plan.stallLimit, extras.stalls),
    teamMemberLimit: plus(plan.teamMemberLimit, extras.seats),
  };
}

/**
 * Called from applyPaymentOutcome() inside its transaction, with the payment
 * row already locked. Only a pending add-on changes: paid starts counting,
 * failed or cancelled closes it. A duplicate callback finds it settled and
 * does nothing.
 */
export async function applyAddOnOutcome(
  tx: Prisma.TransactionClient,
  addOn: { id: string; organizerId: string; status: string; purchasedByUserId: string; kind: string; quantityAdded: number; eventId: string | null },
  outcome: "paid" | "failed" | "cancelled" | "refunded",
  paymentId: string,
) {
  if (addOn.status !== "pending") return;
  const now = new Date();
  if (outcome === "paid") {
    await tx.addOnPurchase.update({ where: { id: addOn.id }, data: { status: "paid", paidAt: now } });
    await tx.auditLog.create({
      data: {
        actorUserId: addOn.purchasedByUserId,
        action: "subscription.add_on_purchased",
        entityType: "Organizer",
        entityId: addOn.organizerId,
        metadata: { addOnPurchaseId: addOn.id, paymentId, kind: addOn.kind, quantityAdded: addOn.quantityAdded, eventId: addOn.eventId },
      },
    });
  } else if (outcome === "failed" || outcome === "cancelled") {
    await tx.addOnPurchase.update({ where: { id: addOn.id }, data: { status: outcome } });
  }
}

/** Called from finalizeRefundSuccess() once a payment is FULLY refunded: the add-on stops counting. Idempotent. */
export async function applyAddOnRefund(tx: Prisma.TransactionClient, paymentId: string, actorUserId: string | null, now = new Date()) {
  const addOn = await tx.addOnPurchase.findUnique({ where: { paymentId }, select: { id: true, organizerId: true, status: true, kind: true } });
  if (!addOn || addOn.status !== "paid") return null;
  await tx.addOnPurchase.update({ where: { id: addOn.id }, data: { status: "refunded", refundedAt: now } });
  await tx.auditLog.create({
    data: { actorUserId, action: "subscription.add_on_refunded", entityType: "Organizer", entityId: addOn.organizerId, metadata: { addOnPurchaseId: addOn.id, paymentId, kind: addOn.kind } },
  });
  return addOn.id;
}
