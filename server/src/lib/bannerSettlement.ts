import type { Prisma } from "@prisma/client";
import { findClash, heldBannersBetween, lockBannerSlots } from "./bannerSlots";

/**
 * Settling a banner payment: turning an AWAITING_PAYMENT banner into a live one once the money is verified, and
 * stopping it when the money is returned. Kept apart from bannerPurchase.ts so paymentService.ts and refundService.ts
 * can call it without an import cycle.
 */

interface BannerForSettlement {
  id: string;
  organizerId: string;
  status: string;
  slot: number | null;
  targetCity: string | null;
  startsAt: Date;
  endsAt: Date;
  requestedById: string | null;
}

/**
 * Called from applyPaymentOutcome() inside its transaction, with the payment row already locked.
 *  - paid while AWAITING_PAYMENT: the banner is approved and will show from its start date;
 *  - paid after the window closed (EXPIRED): revived if its position is still free and it has not ended, otherwise the
 *    money is recorded (paidAt) and a platform admin refunds it from the banners screen;
 *  - failed or cancelled: nothing changes, so the organizer can try paying again.
 */
export async function applyBannerPaymentOutcome(tx: Prisma.TransactionClient, banner: BannerForSettlement, outcome: "paid" | "failed" | "cancelled" | "refunded", paymentId: string) {
  if (outcome !== "paid") return;
  const now = new Date();
  await lockBannerSlots(tx);

  let nextStatus = banner.status;
  if (banner.status === "AWAITING_PAYMENT") {
    nextStatus = "APPROVED";
  } else if (banner.status === "EXPIRED" && banner.slot !== null && banner.endsAt.getTime() > now.getTime()) {
    const held = await heldBannersBetween(tx, banner.startsAt, banner.endsAt, now);
    if (!findClash({ slot: banner.slot, targetCity: banner.targetCity, startsAt: banner.startsAt, endsAt: banner.endsAt, excludeId: banner.id }, held)) nextStatus = "APPROVED";
  }

  await tx.homepageBanner.update({ where: { id: banner.id }, data: { status: nextStatus as "APPROVED", paidAt: now, payBy: null } });
  await tx.auditLog.create({
    data: {
      actorUserId: banner.requestedById,
      action: nextStatus === "APPROVED" ? "homepage_banner.paid" : "homepage_banner.paid_not_live",
      entityType: "HomepageBanner",
      entityId: banner.id,
      metadata: { organizerId: banner.organizerId, paymentId, statusBefore: banner.status, statusAfter: nextStatus },
    },
  });
}

/**
 * Called from finalizeRefundSuccess() inside its transaction once a payment is FULLY refunded. A paid banner stops
 * showing and is marked REFUNDED. Idempotent: a banner already refunded (or never paid) is left alone.
 */
export async function applyBannerRefund(tx: Prisma.TransactionClient, paymentId: string, actorUserId: string | null, now = new Date()) {
  const banner = await tx.homepageBanner.findUnique({ where: { paymentId }, select: { id: true, organizerId: true, status: true, paidAt: true } });
  if (!banner || !banner.paidAt || banner.status === "REFUNDED") return null;
  await tx.homepageBanner.update({ where: { id: banner.id }, data: { status: "REFUNDED", refundedAt: now } });
  await tx.auditLog.create({
    data: {
      actorUserId,
      action: "homepage_banner.refunded",
      entityType: "HomepageBanner",
      entityId: banner.id,
      metadata: { organizerId: banner.organizerId, paymentId, statusBefore: banner.status },
    },
  });
  return banner.id;
}
