import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * Settling a Featured listing payment. Kept apart from featuredPurchase.ts so paymentService.ts and refundService.ts can
 * call it without an import cycle (same shape as bannerSettlement.ts).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

interface ListingForSettlement {
  id: string;
  organizerId: string | null;
  status: string;
  days: number;
  paidAt: Date | null;
  payerUserId: string | null;
}

/**
 * Called from applyPaymentOutcome() inside its transaction with the payment row locked. Paid: the run starts now (also
 * when the payment arrives a little after the window closed, since the money is already taken). Failed or cancelled:
 * nothing changes, so the organizer can try again. Idempotent: an already paid listing is left alone.
 */
export async function applyFeaturedPaymentOutcome(tx: Prisma.TransactionClient, listing: ListingForSettlement, outcome: "paid" | "failed" | "cancelled" | "refunded", paymentId: string) {
  if (outcome !== "paid" || listing.paidAt) return;
  if (listing.status !== "AWAITING_PAYMENT" && listing.status !== "EXPIRED") return;
  const now = new Date();
  await tx.featuredListing.update({
    where: { id: listing.id },
    data: { status: "ACTIVE", paidAt: now, startsAt: now, endsAt: new Date(now.getTime() + listing.days * DAY_MS), payBy: null },
  });
  await tx.auditLog.create({
    data: {
      actorUserId: listing.payerUserId,
      action: "featured_listing.paid",
      entityType: "FeaturedListing",
      entityId: listing.id,
      metadata: { organizerId: listing.organizerId, paymentId, days: listing.days },
    },
  });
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
  return { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now }, event: { status: "PUBLISHED", visibility: "public", archivedAt: null } };
}

/** Prisma filter for listings that are featuring an exhibitor in the directory right now. */
export function liveFeaturedExhibitorWhere(now: Date = new Date()): Prisma.FeaturedListingWhereInput {
  return { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now }, exhibitorBusiness: { is: { directoryListed: true, suspended: false, kycWorkflowStatus: "verified", companyName: { not: null } } } };
}
