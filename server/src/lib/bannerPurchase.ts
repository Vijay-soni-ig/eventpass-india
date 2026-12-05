import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getActivePricingVersion } from "./pricingVersion";
import { getPaymentProvider } from "./payments";
import { createProviderOrderForPayment } from "./paymentService";
import { logAudit } from "./audit";
import { findClash, heldBannersBetween, lockBannerSlots } from "./bannerSlots";

/**
 * Paying for an approved banner. This is money ExhibitTix itself collects (like a plan), so the payment is opened on the
 * PLATFORM gateway account (Payment.paymentAccountId = null). The amount is the one fixed when the banner was requested;
 * the browser names the banner and nothing else. The banner goes live only once the payment is verified (signed checkout
 * callback or webhook), through applyBannerPaymentOutcome().
 */

export class BannerPaymentError extends Error {
  constructor(
    public readonly code: "NOT_FOUND" | "NOT_PAYABLE" | "WINDOW_CLOSED" | "SLOT_TAKEN" | "PAYMENTS_UNAVAILABLE",
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

export interface StartBannerPaymentResult {
  payment: { id: string; amount: string; currency: string; status: string; provider: string | null; providerOrderId: string | null };
  order: { providerOrderId: string; publicKey: string | null; amount: number; currency: string; provider: string | null };
}

/** Starts (or resumes) the payment for a banner. `allowedOrganizerIds` are the organizers the caller may pay for. */
export async function startBannerPayment(params: { bannerId: string; allowedOrganizerIds: string[]; userId: string }): Promise<StartBannerPaymentResult> {
  const now = new Date();
  const pricingVersion = await getActivePricingVersion();
  let provider;
  try {
    provider = getPaymentProvider();
  } catch {
    throw new BannerPaymentError("PAYMENTS_UNAVAILABLE", "Payments are not available right now. Please try again later.", 503);
  }

  const prepared = await prisma.$transaction(async (tx) => {
    await lockBannerSlots(tx);
    const banner = await tx.homepageBanner.findFirst({
      where: { id: params.bannerId, organizerId: { in: params.allowedOrganizerIds } },
      include: { payment: true },
    });
    if (!banner) throw new BannerPaymentError("NOT_FOUND", "Banner not found", 404);
    if (banner.status !== "AWAITING_PAYMENT") throw new BannerPaymentError("NOT_PAYABLE", "This banner is not waiting for payment.", 409);
    if (!banner.payBy || banner.payBy.getTime() <= now.getTime()) throw new BannerPaymentError("WINDOW_CLOSED", "The time to pay for this banner has passed. Request it again to pick new dates.", 409);
    const amount = Number(banner.amount);
    if (!(amount > 0)) throw new BannerPaymentError("NOT_PAYABLE", "This banner has nothing to pay.", 409);

    // Its position is held for it, but make sure no other banner took it some other way (for example an admin edit).
    if (banner.slot !== null) {
      const held = await heldBannersBetween(tx, banner.startsAt, banner.endsAt, now);
      if (findClash({ slot: banner.slot, targetCity: banner.targetCity, startsAt: banner.startsAt, endsAt: banner.endsAt, excludeId: banner.id }, held)) {
        throw new BannerPaymentError("SLOT_TAKEN", "That position was taken by another banner. Request it again for a different position or dates.", 409);
      }
    }

    // Resume an open attempt instead of opening a second gateway order.
    if (banner.payment && ["created", "pending"].includes(banner.payment.status)) {
      // Whoever resumes is the one who is paying now.
      await tx.homepageBanner.update({ where: { id: banner.id }, data: { payerUserId: params.userId } });
      return { paymentId: banner.payment.id, banner };
    }

    const payment = await tx.payment.create({
      data: {
        amount, baseAmount: amount, currency: banner.currency, provider: provider.name, paymentAccountId: null, status: "created",
        platformFeeAmount: 0, gatewayFeeAmount: 0, taxAmount: 0, discountAmount: 0, organizerAmount: 0, platformRevenueAmount: amount,
        pricingVersionId: pricingVersion.id,
        metadata: { kind: "homepage_banner", bannerId: banner.id, slot: banner.slot } as Prisma.InputJsonValue,
      },
    });
    await tx.homepageBanner.update({ where: { id: banner.id }, data: { paymentId: payment.id, payerUserId: params.userId } });
    return { paymentId: payment.id, banner, opened: true as const };
  });

  if ("opened" in prepared) {
    await logAudit({
      actorUserId: params.userId,
      action: "homepage_banner.payment_started",
      entityType: "HomepageBanner",
      entityId: prepared.banner.id,
      metadata: { organizerId: prepared.banner.organizerId, paymentId: prepared.paymentId, amount: Number(prepared.banner.amount) },
    });
  }

  try {
    const opened = await createProviderOrderForPayment({ paymentId: prepared.paymentId, notes: { kind: "homepage_banner", bannerId: prepared.banner.id } });
    const p = opened.payment;
    return {
      payment: { id: p.id, amount: String(p.amount), currency: p.currency, status: p.status, provider: p.provider, providerOrderId: p.providerOrderId },
      order: opened.order,
    };
  } catch {
    throw new BannerPaymentError("PAYMENTS_UNAVAILABLE", "We couldn't reach the payment gateway. Please try again in a minute.", 502);
  }
}
