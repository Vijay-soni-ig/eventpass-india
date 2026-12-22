import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { eventCanBePromoted } from "./homepageBanners";

/**
 * Settling a Featured listing payment. Kept apart from featuredPurchase.ts so paymentService.ts and refundService.ts can
 * call it without an import cycle (same shape as bannerSettlement.ts).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A business that shows in the public directory, so featuring it is worth paying for. */
const featurableBusinessWhere = { directoryListed: true, suspended: false, kycWorkflowStatus: "verified", companyName: { not: null } } satisfies Prisma.ExhibitorBusinessWhereInput;

/**
 * A listing stops showing while its refund is on the way, and comes back by itself if the gateway refuses the refund
 * (the buyer's money is still with us then, so the days they paid for are still theirs).
 */
const noRefundOnTheWay = { payment: { isNot: { refunds: { some: { status: { in: ["REQUESTED", "PROCESSING"] } } } } } } satisfies Prisma.FeaturedListingWhereInput;

interface ListingForSettlement {
  id: string;
  organizerId: string | null;
  eventId: string | null;
  exhibitorBusinessId: string | null;
  days: number;
  payerUserId: string | null;
}

/** Why a paid listing cannot start, or null when it can. Locks the event or business so two payments cannot both start one. */
async function reasonNotToStart(tx: Prisma.TransactionClient, listing: ListingForSettlement, now: Date): Promise<string | null> {
  const running = { status: "ACTIVE" as const, endsAt: { gt: now }, id: { not: listing.id } };
  if (listing.eventId) {
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${listing.eventId} FOR UPDATE`;
    const event = await tx.event.findUnique({ where: { id: listing.eventId }, select: { status: true, visibility: true, archivedAt: true, endDate: true } });
    if (!event || !eventCanBePromoted(event, now)) return "Featured listing paid after the event stopped being public or ended";
    return (await tx.featuredListing.count({ where: { ...running, eventId: listing.eventId } })) > 0 ? "Featured listing paid while the event was already featured" : null;
  }
  if (listing.exhibitorBusinessId) {
    await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${listing.exhibitorBusinessId} FOR UPDATE`;
    const listed = await tx.exhibitorBusiness.count({ where: { id: listing.exhibitorBusinessId, ...featurableBusinessWhere } });
    if (listed === 0) return "Featured listing paid after the business stopped showing in the exhibitor directory";
    return (await tx.featuredListing.count({ where: { ...running, exhibitorBusinessId: listing.exhibitorBusinessId } })) > 0 ? "Featured listing paid while the business was already featured" : null;
  }
  return null;
}

/**
 * Called from applyPaymentOutcome() inside its transaction with the payment row locked. Paid: the run starts now, also
 * when the payment arrives after the window closed or the attempt was replaced, because the money is already taken. If
 * the run cannot start (already featured, or the event or business is no longer public) the listing is recorded as paid
 * but never started, and the returned reason tells the caller to refund it in full. Failed or cancelled: nothing
 * changes, so the buyer can try again. Idempotent: an already paid listing is left alone.
 */
export async function applyFeaturedPaymentOutcome(tx: Prisma.TransactionClient, listing: ListingForSettlement, outcome: "paid" | "failed" | "cancelled" | "refunded", paymentId: string): Promise<{ refundReason: string | null }> {
  if (outcome !== "paid") return { refundReason: null };
  const now = new Date();
  const refundReason = await reasonNotToStart(tx, listing, now);
  // Read again under the lock: the row handed in may be older than a cancel or a second payment.
  const current = await tx.featuredListing.findUniqueOrThrow({ where: { id: listing.id }, select: { paidAt: true } });
  if (current.paidAt) return { refundReason: null };
  await tx.featuredListing.update({
    where: { id: listing.id },
    data: refundReason
      ? { status: "EXPIRED", paidAt: now, payBy: null }
      : { status: "ACTIVE", paidAt: now, startsAt: now, endsAt: new Date(now.getTime() + listing.days * DAY_MS), payBy: null },
  });
  await tx.auditLog.create({
    data: {
      actorUserId: listing.payerUserId,
      action: refundReason ? "featured_listing.paid_not_started" : "featured_listing.paid",
      entityType: "FeaturedListing",
      entityId: listing.id,
      metadata: { organizerId: listing.organizerId, exhibitorBusinessId: listing.exhibitorBusinessId, paymentId, days: listing.days, ...(refundReason ? { refundReason } : {}) },
    },
  });
  return { refundReason };
}

/** Called from finalizeRefundSuccess() once the payment is fully refunded: the listing stops. Idempotent. */
export async function applyFeaturedRefund(tx: Prisma.TransactionClient, paymentId: string, actorUserId: string | null, now = new Date()) {
  const listing = await tx.featuredListing.findUnique({ where: { paymentId }, select: { id: true, organizerId: true, status: true, paidAt: true } });
  if (!listing || !listing.paidAt || listing.status === "REFUNDED") return null;
  await tx.featuredListing.update({ where: { id: listing.id }, data: { status: "REFUNDED", refundedAt: now } });
  await tx.auditLog.create({
    data: {
      actorUserId,
      action: "featured_listing.refunded",
      entityType: "FeaturedListing",
      entityId: listing.id,
      metadata: { organizerId: listing.organizerId, paymentId, statusBefore: listing.status },
    },
  });
  return listing.id;
}

/** Moves unpaid listings whose window passed, and paid ones whose run ended, to EXPIRED. Safe to run any time. */
export async function expireFeaturedListings(now: Date = new Date()): Promise<number> {
  const [unpaid, ended] = await Promise.all([
    prisma.featuredListing.updateMany({ where: { status: "AWAITING_PAYMENT", payBy: { lte: now } }, data: { status: "EXPIRED" } }),
    prisma.featuredListing.updateMany({ where: { status: "ACTIVE", endsAt: { lte: now } }, data: { status: "EXPIRED" } }),
  ]);
  return unpaid.count + ended.count;
}

/** Prisma filter for listings that are featuring an event right now. */
export function liveFeaturedWhere(now: Date = new Date()): Prisma.FeaturedListingWhereInput {
  return { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now }, ...noRefundOnTheWay, event: { status: "PUBLISHED", visibility: "public", archivedAt: null } };
}

/** Prisma filter for listings that are featuring an exhibitor in the directory right now. */
export function liveFeaturedExhibitorWhere(now: Date = new Date()): Prisma.FeaturedListingWhereInput {
  return { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now }, ...noRefundOnTheWay, exhibitorBusiness: { is: featurableBusinessWhere } };
}
