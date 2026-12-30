import { Router } from "express";
import { z } from "zod";
import { calculatePricing } from "../lib/pricingEngine";
import { prisma } from "../lib/prisma";
import { loadLaunchOffers } from "../lib/planPurchase";
import { aiAvailable } from "../lib/ai/gateway";
import { AI_PLAN_CAPS } from "../lib/ai/planCaps";
import { planAllowsExhibitions } from "../lib/entitlementService";
import { getActivePricingVersion } from "../lib/pricingVersion";
import { publicReadRateLimit } from "../middleware/rateLimit";

const router = Router();

// Public, unauthenticated — pure calculation against a server-computed base
// amount the caller already knows (a ticket type's price × quantity, or a
// stall's price), never against tenant data. This is informational only:
// the frontend uses it to display an accurate price BEFORE creating a
// booking, but booking/payment creation always recalculates independently
// via the exact same calculatePricing() function — this endpoint's response
// is never trusted as the actual charge amount. See
// docs/PHASE_19A_COMMERCIAL_FOUNDATION_REPORT.md.
//
// `eventId` + `kind` select which of the Event's processing-fee settings
// applies (visitor tickets or exhibitor stalls). Only that one setting is
// read; nothing else about the Event is returned.
const quoteQuerySchema = z
  .object({
    baseAmount: z.coerce.number().min(0),
    eventId: z.string().trim().min(1).max(100).optional(),
    kind: z.enum(["ticket", "stall"]).optional(),
    /** A group discount the page already worked out from the event's public tiers; display only, checkout recomputes it. */
    discountAmount: z.coerce.number().min(0).optional(),
  })
  .refine((value) => (value.eventId === undefined) === (value.kind === undefined), {
    message: "eventId and kind must be sent together",
  });

router.get("/quote", publicReadRateLimit, async (req, res) => {
  const parsed = quoteQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  let processingFeePaidBy: "organizer" | "buyer" | undefined;
  if (parsed.data.eventId) {
    const event = await prisma.event.findFirst({
      where: { id: parsed.data.eventId, archivedAt: null },
      select: { ticketProcessingFeePaidBy: true, stallProcessingFeePaidBy: true },
    });
    if (!event) return res.status(404).json({ error: "Event not found" });
    processingFeePaidBy = parsed.data.kind === "stall" ? event.stallProcessingFeePaidBy : event.ticketProcessingFeePaidBy;
  }

  const breakdown = await calculatePricing(parsed.data.baseAmount, { processingFeePaidBy, discountAmount: parsed.data.discountAmount });
  res.json({ breakdown });
});

/**
 * Public, read-only: what the Pricing page and the in-app plan panel show.
 * The plan rows and add-on rates are the same ones every purchase is charged
 * from, so a price a platform admin edits changes here at once. Only what a
 * visitor needs: no ids, subscriber counts or internal flags.
 */
router.get("/plans", publicReadRateLimit, async (_req, res) => {
  const [plans, rates, offers, aiOn, foundingClaimed] = await Promise.all([
    prisma.plan.findMany({ where: { active: true }, orderBy: { price: "asc" } }),
    prisma.addOnRate.findMany({ orderBy: [{ planCode: "asc" }, { kind: "asc" }] }),
    loadLaunchOffers(),
    aiAvailable(),
    prisma.foundingOrganizer.count(),
  ]);
  // What ExhibitTix takes on paid ticket and stall orders. Null: nothing (0% commission), the public claim today.
  const version = await getActivePricingVersion().catch(() => null);
  const commission =
    version && version.platformFeeType !== "none"
      ? {
          feeType: version.platformFeeType,
          feePercent: version.platformFeePercent === null ? null : Number(version.platformFeePercent),
          feeFixedAmount: version.platformFeeFixedAmount === null ? null : Number(version.platformFeeFixedAmount),
          paidBy: version.feePaidBy,
        }
      : null;
  res.json({
    commission,
    launchOffers: {
      // Once every place is taken the offer is over, even before an admin switches it off.
      founding: offers.foundingEnabled && foundingClaimed < offers.foundingSlotLimit
        ? { slotLimit: offers.foundingSlotLimit, discountPercent: offers.foundingDiscountPercent, discountMonths: offers.foundingDiscountMonths, firstGrowthFree: offers.firstGrowthFree }
        : null,
      annual: offers.annualLaunchPrice !== null && offers.annualLaunchDeadline > new Date() ? { price: offers.annualLaunchPrice, deadline: offers.annualLaunchDeadline.toISOString() } : null,
    },
    plans: plans.map((p) => ({
      code: p.code,
      name: p.name,
      price: Number(p.price),
      currency: p.currency,
      billingInterval: p.billingInterval,
      eventLimit: p.eventLimit,
      attendeePerEventLimit: p.attendeePerEventLimit,
      stallLimit: p.stallLimit,
      teamMemberLimit: p.teamMemberLimit,
      exhibitions: planAllowsExhibitions(p),
      tagline: p.websiteTagline,
      points: p.websitePoints,
      support: p.websiteSupport,
      recommended: p.recommended,
      // Null: no monthly count for this plan. Left out while AI help is not switched on, so the site never offers it.
      ...(aiOn ? { aiHelp: AI_PLAN_CAPS[p.id] ? { fills: AI_PLAN_CAPS[p.id].expo_draft, questions: AI_PLAN_CAPS[p.id].ask_event } : null } : {}),
    })),
    addOnRates: rates.map((r) => ({ planCode: r.planCode, kind: r.kind, packSize: r.packSize, price: Number(r.price), maxTotal: r.maxTotal, maxPacks: r.maxPacks })),
  });
});

export default router;
