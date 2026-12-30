import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { financialMutationRateLimit } from "../middleware/rateLimit";
import { buildPlanInvoice, PlanInvoiceError } from "../lib/planInvoice";
import { applyReferralCode, listPlanPurchases, PlanPurchaseError, PURCHASABLE_PLAN_CODES, quotePlans, ReferralError, referralSummary, startPlanPurchase } from "../lib/planPurchase";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { organizerIdsWithPermission } from "../lib/access";
import { getOrganizerEntitlement } from "../lib/entitlementService";
import { fullestEvent, limitOffer, LIMIT_RESOURCES } from "../lib/limitOffers";
import { ADD_ON_KINDS, AddOnError, listAddOnPurchases, MAX_PACKS_PER_PURCHASE, quoteAddOns, startAddOnPurchase } from "../lib/addOns";

const router = Router();

router.use(requireAuth, requireOrganizerAccess);

/**
 * An organizer's own subscription — read-only, self-service view. Scoped
 * via organizerIdsWithPermission exactly like every other organizer-scoped
 * route (routes/organizerPayments.ts, routes/bookings.ts, etc.) — the
 * organizer id is NEVER taken from the request, only resolved from the
 * caller's own membership rows, so there is no IDOR surface here at all.
 *
 * Reuses "payment:view" rather than introducing a new permission: a
 * subscription's price/period is financial/commercial data of the same
 * character as a Payment, and "payment:view" already exists on exactly
 * the roles (owner/admin/finance) who should reasonably see it — see
 * docs/PHASE_20B_SUBSCRIPTION_LIFECYCLE_REPORT.md Section 9 for the full
 * reasoning.
 *
 * A caller can belong to more than one organizer (OrganizerMembership is
 * unrestricted), so this returns one entry per organizer in scope rather
 * than guessing which one "the" organizer is — matching the existing
 * list-style pattern other organizer-scoped routes already use.
 */
router.get("/", async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "payment:view");
  if (organizerIds.length === 0) {
    return res.status(403).json({ error: "You do not have permission to view subscription/billing information" });
  }

  const [organizers, subscriptions] = await Promise.all([
    prisma.organizer.findMany({ where: { id: { in: organizerIds } }, select: { id: true, name: true } }),
    prisma.subscription.findMany({
      where: { organizerId: { in: organizerIds } },
      include: { plan: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  // Phase 20C: usage vs. limits, for the "24/25 exhibitors" style UI. This
  // is a read-only report (getOrganizerEntitlement never gates anything —
  // only the assert* functions used at actual write points do), computed
  // fresh per request, never cached.
  const [usageByOrganizer, fullestByOrganizer] = await Promise.all([
    Promise.all(organizers.map((o) => getOrganizerEntitlement(o.id))),
    Promise.all(organizers.map((o) => fullestEvent(o.id))),
  ]);

  const results = organizers.map((organizer, i) => ({
    organizer,
    // The most recent row is "current" — Subscription is a history model
    // (see schema.prisma's own doc comment), and every lifecycle
    // transition in this phase updates the existing row in place rather
    // than inserting a new one, so in practice there is exactly one row
    // per organizer today; this stays correct if that ever changes.
    subscription: subscriptions.find((s) => s.organizerId === organizer.id) ?? null,
    usage: usageByOrganizer[i].usage,
    trialConsumed: usageByOrganizer[i].trialConsumed,
    /** The upcoming event closest to its attendee limit, with extra attendees bought for it counted in. Null: nothing sold yet. */
    fullestEvent: fullestByOrganizer[i],
    attendeePerEventLimit: usageByOrganizer[i].plan.attendeePerEventLimit,
  }));

  res.json({ subscriptions: results });
});

/**
 * Plans this organizer can buy, priced on the server with any launch offer,
 * plus their founding-offer status and recent purchases. Same "payment:view"
 * scope as the subscription itself; the organizer id in the path must be one
 * of the caller's own organizers.
 */
router.get("/:organizerId/plans", async (req, res) => {
  const viewIds = await organizerIdsWithPermission(req.user!, "payment:view");
  if (!viewIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "You do not have permission to view billing for this organizer" });
  }
  const purchaseIds = await organizerIdsWithPermission(req.user!, "plan:purchase");
  const [{ quotes, founding }, purchases, referral] = await Promise.all([
    quotePlans(req.params.organizerId),
    listPlanPurchases(req.params.organizerId),
    referralSummary(req.params.organizerId),
  ]);
  res.json({ plans: quotes, founding, purchases, referral, canPurchase: purchaseIds.includes(req.params.organizerId) });
});

const limitOfferQuery = z.object({
  resource: z.enum(LIMIT_RESOURCES),
  needed: z.coerce.number().int().min(1).max(1_000_000).optional(),
  eventId: z.string().min(1).max(100).optional(),
  needsStalls: z.enum(["true", "false"]).optional(),
});

/**
 * What would raise a full limit, for the window shown where the person was stopped. Any active member of the organizer
 * may ask, because anyone can run into a limit; prices go only to a person who can buy, the others get who to ask.
 */
router.get("/:organizerId/limit-offer", async (req, res) => {
  const { organizerId } = req.params;
  const memberOf = await organizerIdsWithPermission(req.user!, "dashboard:view");
  if (!memberOf.includes(organizerId)) return res.status(403).json({ error: "You do not have access to this organizer" });
  const parsed = limitOfferQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const buyerOf = await organizerIdsWithPermission(req.user!, "plan:purchase");
  const offer = await limitOffer({ organizerId, ...parsed.data, needsStalls: parsed.data.needsStalls === "true", canPurchase: buyerOf.includes(organizerId) });
  if (!offer) return res.status(404).json({ error: "Event not found" });
  res.json({ offer });
});

/** Printable invoice for one paid plan purchase. Same "payment:view" scope; another organizer's purchase is a 404. */
router.get("/:organizerId/purchases/:purchaseId/invoice", async (req, res) => {
  const viewIds = await organizerIdsWithPermission(req.user!, "payment:view");
  if (!viewIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "You do not have permission to view billing for this organizer" });
  }
  try {
    res.json({ invoice: await buildPlanInvoice(req.params.organizerId, req.params.purchaseId) });
  } catch (error) {
    if (error instanceof PlanInvoiceError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

const purchaseSchema = z.object({ planCode: z.enum(PURCHASABLE_PLAN_CODES) }).strict();

/**
 * Starts buying a plan. The body names the plan only; the price comes from
 * the server. Returns a gateway order to pay, or activated=true when an
 * offer makes it free. The plan switches only after the payment is
 * verified (POST /api/payments/:id/verify or the gateway webhook).
 */
router.post("/:organizerId/purchase", financialMutationRateLimit, async (req, res) => {
  const purchaseIds = await organizerIdsWithPermission(req.user!, "plan:purchase");
  if (!purchaseIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "Only the organizer's owner can buy a plan" });
  }
  const parsed = purchaseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose one of the plans on offer" });

  try {
    const result = await startPlanPurchase({ organizerId: req.params.organizerId, planCode: parsed.data.planCode, userId: req.user!.id });
    res.status(result.activated ? 200 : 201).json(result);
  } catch (err) {
    if (err instanceof PlanPurchaseError) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error("plan purchase failed", err instanceof Error ? err.message : err);
    return res.status(500).json({ error: "Could not start the purchase. Please try again." });
  }
});


/**
 * Add-ons the organizer's current plan offers (extra attendees for one event,
 * extra stalls, team seats, extra Growth Annual events), with the room left
 * under each cap, and recent add-on purchases. Same scope as /plans.
 */
router.get("/:organizerId/add-ons", async (req, res) => {
  const viewIds = await organizerIdsWithPermission(req.user!, "payment:view");
  if (!viewIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "You do not have permission to view billing for this organizer" });
  }
  const purchaseIds = await organizerIdsWithPermission(req.user!, "plan:purchase");
  const [quote, purchases] = await Promise.all([quoteAddOns(req.params.organizerId), listAddOnPurchases(req.params.organizerId)]);
  res.json({ ...quote, purchases, canPurchase: purchaseIds.includes(req.params.organizerId), maxPacksPerPurchase: MAX_PACKS_PER_PURCHASE });
});

const addOnSchema = z
  .object({
    kind: z.enum(ADD_ON_KINDS),
    packs: z.number().int().min(1).max(MAX_PACKS_PER_PURCHASE),
    eventId: z.string().uuid().optional(),
  })
  .strict();

/**
 * Owner-only: starts buying an add-on. The body names the add-on, how many
 * packs and (for attendees) the event; the price comes from the server. The
 * add-on counts only after the payment is verified.
 */
router.post("/:organizerId/add-ons", financialMutationRateLimit, async (req, res) => {
  const purchaseIds = await organizerIdsWithPermission(req.user!, "plan:purchase");
  if (!purchaseIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "Only the organizer's owner can buy add-ons" });
  }
  const parsed = addOnSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose an add-on and how many packs (1 to 10)" });
  try {
    const result = await startAddOnPurchase({ organizerId: req.params.organizerId, userId: req.user!.id, ...parsed.data });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof AddOnError) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error("add-on purchase failed", err instanceof Error ? err.message : err);
    return res.status(500).json({ error: "Could not start the purchase. Please try again." });
  }
});

const referralSchema = z.object({ code: z.string().trim().min(1, "Enter a referral code").max(32) }).strict();

/** Owner-only: record which organizer referred this one (once, before its first paid plan). */
router.post("/:organizerId/referral", financialMutationRateLimit, async (req, res) => {
  const purchaseIds = await organizerIdsWithPermission(req.user!, "plan:purchase");
  if (!purchaseIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "Only the organizer's owner can add a referral code" });
  }
  const parsed = referralSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const result = await applyReferralCode({ organizerId: req.params.organizerId, rawCode: parsed.data.code, userId: req.user!.id });
    res.json(result);
  } catch (err) {
    if (err instanceof ReferralError) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error("referral code failed", err instanceof Error ? err.message : err);
    return res.status(500).json({ error: "Could not apply the referral code. Please try again." });
  }
});

export default router;
