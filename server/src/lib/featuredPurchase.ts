import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getActivePricingVersion } from "./pricingVersion";
import { getPaymentProvider } from "./payments";
import { createProviderOrderForPayment } from "./paymentService";
import { logAudit } from "./audit";
import { eventCanBePromoted } from "./homepageBanners";
import { FEATURED_PAYMENT_WINDOW_HOURS, featuredExhibitorPack, featuredPack } from "./featuredPacks";

/**
 * Buying a Featured listing. ExhibitTix collects this fee itself (platform gateway account, like a plan or a banner).
 * The price comes from the server's pack list; the browser names the event and the pack only. The listing becomes
 * ACTIVE only once the payment is verified (featuredSettlement.applyFeaturedPaymentOutcome).
 */

export class FeaturedPurchaseError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "BAD_PACK" | "NOT_ELIGIBLE" | "ALREADY_FEATURED" | "NOT_PAYABLE" | "WINDOW_CLOSED" | "PAYMENTS_UNAVAILABLE",
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}


/** Creates the listing and opens its payment, or resumes the open one for the same event and pack. */
export async function startFeaturedPurchase(params: { eventId: string; packId: string; allowedOrganizerIds: string[]; userId: string }) {
  const pack = featuredPack(params.packId);
  if (!pack) throw new FeaturedPurchaseError("BAD_PACK", "Choose one of the listed Featured packs.");
  const now = new Date();
  const pricingVersion = await getActivePricingVersion();
  let provider;
  try {
    provider = getPaymentProvider();
  } catch {
    throw new FeaturedPurchaseError("PAYMENTS_UNAVAILABLE", "Payments are not available right now. Please try again later.", 503);
  }

  const prepared = await prisma.$transaction(async (tx) => {
    const event = await tx.event.findFirst({
      where: { id: params.eventId, organizerId: { in: params.allowedOrganizerIds } },
      select: { id: true, organizerId: true, status: true, visibility: true, archivedAt: true, endDate: true },
    });
    if (!event) throw new FeaturedPurchaseError("NOT_FOUND", "Event not found", 404);
    if (!eventCanBePromoted(event, now)) throw new FeaturedPurchaseError("NOT_ELIGIBLE", "Only a published, public event that has not ended can be featured.", 409);
    // One listing at a time per event: serialise on the event row so two taps cannot both pass the check.
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${event.id} FOR UPDATE`;
    const live = await tx.featuredListing.findFirst({ where: { eventId: event.id, status: "ACTIVE", endsAt: { gt: now } }, select: { id: true } });
    if (live) throw new FeaturedPurchaseError("ALREADY_FEATURED", "This event is already featured. You can buy another run when it ends.", 409);

    const open = await tx.featuredListing.findFirst({
      where: { eventId: event.id, status: "AWAITING_PAYMENT", payBy: { gt: now } },
      include: { payment: true },
    });
    if (open && open.days === pack.days && open.payment && ["created", "pending"].includes(open.payment.status)) {
      await tx.featuredListing.update({ where: { id: open.id }, data: { payerUserId: params.userId } });
      return { listingId: open.id, paymentId: open.payment.id, organizerId: event.organizerId, opened: false as const };
    }
    // A different pack replaces the unpaid attempt.
    if (open) await tx.featuredListing.update({ where: { id: open.id }, data: { status: "EXPIRED", payBy: null } });

    const payment = await tx.payment.create({
      data: {
        amount: pack.amount, baseAmount: pack.amount, currency: "INR", provider: provider.name, paymentAccountId: null, status: "created",
        platformFeeAmount: 0, gatewayFeeAmount: 0, taxAmount: 0, discountAmount: 0, organizerAmount: 0, platformRevenueAmount: pack.amount,
        pricingVersionId: pricingVersion.id,
        metadata: { kind: "featured_listing", eventId: event.id, days: pack.days } as Prisma.InputJsonValue,
      },
    });
    const listing = await tx.featuredListing.create({
      data: {
        organizerId: event.organizerId, eventId: event.id, days: pack.days, amount: pack.amount, currency: "INR",
        payBy: new Date(now.getTime() + FEATURED_PAYMENT_WINDOW_HOURS * 60 * 60 * 1000), payerUserId: params.userId, paymentId: payment.id,
      },
    });
    return { listingId: listing.id, paymentId: payment.id, organizerId: event.organizerId, opened: true as const };
  });

  if (prepared.opened) {
    await logAudit({
      actorUserId: params.userId,
      action: "featured_listing.payment_started",
      entityType: "FeaturedListing",
      entityId: prepared.listingId,
      metadata: { organizerId: prepared.organizerId, paymentId: prepared.paymentId, days: pack.days, amount: pack.amount },
    });
  }

  try {
    const opened = await createProviderOrderForPayment({ paymentId: prepared.paymentId, notes: { kind: "featured_listing", featuredListingId: prepared.listingId } });
    const p = opened.payment;
    return {
      listingId: prepared.listingId,
      payment: { id: p.id, amount: String(p.amount), currency: p.currency, status: p.status, provider: p.provider, providerOrderId: p.providerOrderId },
      order: opened.order,
    };
  } catch {
    throw new FeaturedPurchaseError("PAYMENTS_UNAVAILABLE", "We couldn't reach the payment gateway. Please try again in a minute.", 502);
  }
}

/**
 * Buying a Featured spot for an exhibitor business in the directory. Same rules as for events: the server prices it from
 * its pack list, the listing goes live only after the verified payment, one live listing per business. The business must
 * already be showing in the directory (opted in, verified, not suspended); featuring a hidden business would waste money.
 */
export async function startFeaturedExhibitorPurchase(params: { businessId: string; packId: string; allowedBusinessIds: string[]; userId: string }) {
  const pack = featuredExhibitorPack(params.packId);
  if (!pack) throw new FeaturedPurchaseError("BAD_PACK", "Choose one of the listed Featured packs.");
  const now = new Date();
  const pricingVersion = await getActivePricingVersion();
  let provider;
  try {
    provider = getPaymentProvider();
  } catch {
    throw new FeaturedPurchaseError("PAYMENTS_UNAVAILABLE", "Payments are not available right now. Please try again later.", 503);
  }

  const prepared = await prisma.$transaction(async (tx) => {
    if (!params.allowedBusinessIds.includes(params.businessId)) throw new FeaturedPurchaseError("NOT_FOUND", "Business not found", 404);
    await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${params.businessId} FOR UPDATE`;
    const business = await tx.exhibitorBusiness.findUnique({
      where: { id: params.businessId },
      select: { id: true, directoryListed: true, suspended: true, kycWorkflowStatus: true, companyName: true },
    });
    if (!business) throw new FeaturedPurchaseError("NOT_FOUND", "Business not found", 404);
    if (!business.directoryListed || business.suspended || business.kycWorkflowStatus !== "verified" || !business.companyName) {
      throw new FeaturedPurchaseError("NOT_ELIGIBLE", "Your business must be verified and listed in the exhibitor directory before it can be featured.", 409);
    }
    const live = await tx.featuredListing.findFirst({ where: { exhibitorBusinessId: business.id, status: "ACTIVE", endsAt: { gt: now } }, select: { id: true } });
    if (live) throw new FeaturedPurchaseError("ALREADY_FEATURED", "Your business is already featured. You can buy another run when it ends.", 409);

    const open = await tx.featuredListing.findFirst({
      where: { exhibitorBusinessId: business.id, status: "AWAITING_PAYMENT", payBy: { gt: now } },
      include: { payment: true },
    });
    if (open && open.days === pack.days && open.payment && ["created", "pending"].includes(open.payment.status)) {
      await tx.featuredListing.update({ where: { id: open.id }, data: { payerUserId: params.userId } });
      return { listingId: open.id, paymentId: open.payment.id, businessId: business.id, opened: false as const };
    }
    if (open) await tx.featuredListing.update({ where: { id: open.id }, data: { status: "EXPIRED", payBy: null } });

    const payment = await tx.payment.create({
      data: {
        amount: pack.amount, baseAmount: pack.amount, currency: "INR", provider: provider.name, paymentAccountId: null, status: "created",
        platformFeeAmount: 0, gatewayFeeAmount: 0, taxAmount: 0, discountAmount: 0, organizerAmount: 0, platformRevenueAmount: pack.amount,
        pricingVersionId: pricingVersion.id,
        metadata: { kind: "featured_exhibitor", exhibitorBusinessId: business.id, days: pack.days } as Prisma.InputJsonValue,
      },
    });
    const listing = await tx.featuredListing.create({
      data: {
        exhibitorBusinessId: business.id, days: pack.days, amount: pack.amount, currency: "INR",
        payBy: new Date(now.getTime() + FEATURED_PAYMENT_WINDOW_HOURS * 60 * 60 * 1000), payerUserId: params.userId, paymentId: payment.id,
      },
    });
    return { listingId: listing.id, paymentId: payment.id, businessId: business.id, opened: true as const };
  });

  if (prepared.opened) {
    await logAudit({
      actorUserId: params.userId,
      action: "featured_listing.payment_started",
      entityType: "FeaturedListing",
      entityId: prepared.listingId,
      metadata: { exhibitorBusinessId: prepared.businessId, paymentId: prepared.paymentId, days: pack.days, amount: pack.amount },
    });
  }

  try {
    const opened = await createProviderOrderForPayment({ paymentId: prepared.paymentId, notes: { kind: "featured_exhibitor", featuredListingId: prepared.listingId } });
    const p = opened.payment;
    return {
      listingId: prepared.listingId,
      payment: { id: p.id, amount: String(p.amount), currency: p.currency, status: p.status, provider: p.provider, providerOrderId: p.providerOrderId },
      order: opened.order,
    };
  } catch {
    throw new FeaturedPurchaseError("PAYMENTS_UNAVAILABLE", "We couldn't reach the payment gateway. Please try again in a minute.", 502);
  }
}
