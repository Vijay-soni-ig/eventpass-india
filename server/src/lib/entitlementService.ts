import type { Response } from "express";
import { Prisma, type Plan, type Subscription } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { FREE_PLAN_ID, isPaidPeriodOver } from "./planPurchaseSettlement";
import { addOnExtras, eventAttendeeExtras, withAddOns } from "./addOnSettlement";

/**
 * Phase 20C — plan entitlement enforcement. Makes the Plan/Subscription
 * data Phase 20B introduced actually gate write operations, without any
 * billing collection, Razorpay, or GST work — those remain exactly as
 * deferred as docs/PHASE_20A/20B already established.
 *
 * Every assert* function here is meant to be called from INSIDE a
 * `prisma.$transaction()` block that has already locked the organizer row
 * via lockOrganizerForEntitlement() — that's what makes "count usage, then
 * write" race-safe under concurrency (see this file's own concurrency note
 * below, and docs/PHASE_20C_PLAN_ENFORCEMENT_REPORT.md Section 9).
 */

type PrismaClientOrTx = typeof prisma | Prisma.TransactionClient;

export class EntitlementError extends Error {
  constructor(
    public readonly details: {
      code: "PLAN_LIMIT_EXCEEDED" | "SUBSCRIPTION_NOT_ELIGIBLE";
      resource: "exhibition" | "exhibitor" | "visitor" | "stall" | "team_member";
      message: string;
      currentUsage?: number;
      limit?: number | null;
      plan: string;
      action: "upgrade" | "contact_admin";
    }
  ) {
    super(details.message);
    this.name = "EntitlementError";
  }
}

/**
 * Locks the Organizer row for the duration of the enclosing transaction so
 * a concurrent request against the SAME organizer blocks here until this
 * transaction commits or rolls back, then re-evaluates against the
 * now-current count — exactly the same "lock the parent row, recompute,
 * then act" pattern refundService.ts already uses for refund concurrency.
 * One lock target (the Organizer row) serves all five entitlement checks
 * uniformly, since every one of them is ultimately scoped to one organizer.
 *
 * Deliberately NEVER used around a network call (e.g. the payment
 * provider) — see routes/bookings.ts's ticket-booking flow, which reserves
 * the booking row inside this lock and only creates the payment/gateway
 * order afterward, outside it.
 */
export async function lockOrganizerForEntitlement(tx: Prisma.TransactionClient, organizerId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "organizers" WHERE "id" = ${organizerId} FOR UPDATE`;
}

async function loadEntitlementContext(client: PrismaClientOrTx, organizerId: string): Promise<{ subscription: Subscription; plan: Plan }> {
  const subscription = await client.subscription.findFirst({
    where: { organizerId },
    include: { plan: true },
    orderBy: { createdAt: "desc" },
  });
  if (!subscription) {
    // Should never happen for any organizer created after Phase 20B's
    // migration/organizer-bootstrap change — every organizer gets a
    // Subscription at creation time. Fails loudly rather than silently
    // treating a missing subscription as "unlimited".
    throw new Error(
      `Organizer "${organizerId}" has no Subscription row. This should never happen outside a broken migration/backfill — see docs/PHASE_20B_SUBSCRIPTION_LIFECYCLE_REPORT.md.`
    );
  }
  // A paid plan whose period is over gives Free limits from that moment,
  // even before the planExpiry sweep has stored the change.
  // Paid add-ons (extra stalls, seats, Growth Annual events, attendees) raise the plan's limits while they last.
  const extras = await addOnExtras(client, organizerId);
  if (isPaidPeriodOver(subscription)) {
    const free = await client.plan.findUnique({ where: { id: FREE_PLAN_ID } });
    if (free) return { subscription: { ...subscription, planId: free.id, currentPeriodEnd: null }, plan: withAddOns(free, extras) };
  }
  return { subscription, plan: withAddOns(subscription.plan, extras) };
}

/**
 * A cancelled or expired subscription has no active commercial
 * relationship at all — every entitlement-checked action is rejected
 * outright, regardless of the plan's own limits. `trialing`, `active`, and
 * the schema-default `inactive` (never actually written by any code path —
 * see subscriptionService.ts) all proceed to the resource-specific limit
 * check below.
 */
function assertSubscriptionEligible(subscription: Subscription, planName: string): void {
  if (subscription.status === "cancelled" || subscription.status === "expired") {
    throw new EntitlementError({
      code: "SUBSCRIPTION_NOT_ELIGIBLE",
      resource: "exhibition",
      message: `This organizer's subscription is ${subscription.status} and cannot perform this action. Contact an administrator to reactivate or start a new subscription.`,
      plan: planName,
      action: "contact_admin",
    });
  }
}

// ---------------------------------------------------------------------------
// Counting rules — each documented individually; see
// docs/PHASE_20C_PLAN_ENFORCEMENT_REPORT.md for the full reasoning behind
// each choice (existing analytics precedent where one exists, and why this
// phase's entitlement definition sometimes deliberately differs from it).
// ---------------------------------------------------------------------------

// Exhibitor: a business occupies a "slot" against the plan's exhibitor
// limit from the moment its application is APPROVED (not merely "applied",
// which hasn't been accepted onto the show floor yet) until it is
// cancelled/rejected. This is intentionally broader than
// analyticsService.ts's own "confirmedExhibitors" metric (which counts only
// "confirmed" — i.e. approved AND paid for a stall), because the
// entitlement question is "how many businesses is this organizer currently
// managing on their show floor", not "how many have fully completed
// checkout" — an approved-but-not-yet-paid exhibitor is still consuming
// real organizer attention/capacity. Enforced at the ONE place a row
// transitions into this set: exhibitions.ts's application-review PATCH.
const CONSUMING_EXHIBITOR_STATUSES = ["approved", "stall_pending", "stall_reserved", "payment_pending", "confirmed"] as const;

// Visitor: a ticket booking consumes a "registration slot" unless it never
// completed (payment "failed") or was fully refunded (which, per Phase
// 19B, also revokes check-in eligibility — the same "no longer a valid
// attendee" semantics this entitlement count mirrors). A booking that's
// merely "created" (payment not yet completed) still counts, deliberately
// — this is a registration-capacity limit, not a "cash collected" metric,
// and letting an unpaid-but-pending registration slip through uncounted
// would make the limit trivially bypassable by abandoning checkout.
// Exported (Phase 21C) so routes/bookings.ts's per-ticket-type remaining-
// stock check (a different capacity concept — inventory, not the
// organizer-wide visitor limit above) uses the exact same "what counts as
// consumed" status list rather than a second, potentially-drifting copy.
// "cancelled" is an abandoned checkout released when an abandoned checkout expired (before the conversion to Event tickets)
// (or a cancelled payment attempt): it holds nothing, and a late capture for
// it is refunded rather than reviving the booking.
export const NON_CONSUMING_TICKET_STATUSES = ["failed", "cancelled", "refunded"] as const;

// Active exhibition: everything except "completed" and "cancelled" counts —
// draft/live/paused all represent an exhibition the organizer is still
// actively running or preparing, occupying one of the plan's exhibition
// slots. A completed or cancelled exhibition frees the slot (a cancelled
// standalone event already did; the lifetime Starter-trial count is separate).
const NON_ACTIVE_EXHIBITION_STATUSES = ["completed", "cancelled"] as const;
const NON_ACTIVE_EVENT_STATUSES = ["COMPLETED", "CANCELLED"] as const;

/**
 * Standalone Universal Events (conference, workshop, ...) have no Exhibition
 * row, so counting only `exhibition` rows let organizers create unlimited
 * standalone events past `plan.eventLimit` on paid plans. Exhibition-typed Events always have a paired Exhibition
 * row and are already counted through it, so only events with NO linked
 * exhibition and a non-EXHIBITION type are added here (no double counting).
 */
function standaloneEventWhere(organizerId: string): Prisma.EventWhereInput {
  return { organizerId, exhibition: { is: null }, eventType: { not: "EXHIBITION" } };
}

/**
 * `active` is the ongoing-capacity count compared against `plan.eventLimit`
 * (non-completed exhibitions + non-completed/cancelled/archived standalone
 * events). `everCreated` is the lifetime count of exhibitions and standalone
 * events: the Starter free trial covers exactly ONE event in total.
 */
async function countOrganizerEvents(client: PrismaClientOrTx, organizerId: string): Promise<{ active: number; everCreated: number }> {
  const [activeExhibitions, allExhibitions, activeStandalone, allStandalone] = await Promise.all([
    client.exhibition.count({ where: { organizerId, status: { notIn: [...NON_ACTIVE_EXHIBITION_STATUSES] } } }),
    client.exhibition.count({ where: { organizerId } }),
    client.event.count({ where: { ...standaloneEventWhere(organizerId), archivedAt: null, status: { notIn: [...NON_ACTIVE_EVENT_STATUSES] } } }),
    client.event.count({ where: standaloneEventWhere(organizerId) }),
  ]);
  return { active: activeExhibitions + activeStandalone, everCreated: allExhibitions + allStandalone };
}

/**
 * Standalone Universal Event creation (POST /api/events). Same rules as
 * exhibitions: a Starter+trialing organizer gets one free event in total;
 * every other plan is checked against `plan.eventLimit` over exhibitions and
 * standalone events together.
 */
export async function assertCanCreateStandaloneEvent(tx: Prisma.TransactionClient, organizerId: string): Promise<void> {
  const { subscription, plan } = await loadEntitlementContext(tx, organizerId);
  assertSubscriptionEligible(subscription, plan.name);
  if (plan.code === "starter" && subscription.status === "trialing") {
    // The free trial covers ONE event in total (exhibition or standalone).
    const { everCreated } = await countOrganizerEvents(tx, organizerId);
    if (everCreated >= 1) {
      throw new EntitlementError({
        code: "PLAN_LIMIT_EXCEEDED",
        resource: "exhibition",
        message: `Your Starter plan's free first event has already been used. Upgrade your plan or contact an admin to create another event.`,
        currentUsage: everCreated,
        limit: 1,
        plan: plan.name,
        action: "upgrade",
      });
    }
    return;
  }
  if (plan.eventLimit === null) return;
  const { active } = await countOrganizerEvents(tx, organizerId);
  if (active >= plan.eventLimit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "exhibition",
      message: `Your ${plan.name} plan allows ${plan.eventLimit} active event${plan.eventLimit === 1 ? "" : "s"}, and exhibitions and other events count together (drafts too). Finish or archive one, or upgrade your plan.`,
      currentUsage: active,
      limit: plan.eventLimit,
      plan: plan.name,
      action: "upgrade",
    });
  }
}

/**
 * Exhibition creation — two write paths call this: POST /api/exhibitions
 * and POST /api/exhibitions/:id/duplicate (both create exactly one new
 * Exhibition row).
 *
 * Two distinct rules, not one:
 *   1. Starter + trialing (the free-first-exhibition trial, Phase 20A/20B):
 *      a ONE-TIME LIFETIME check — has this organizer EVER created any
 *      exhibition, in any status, including "completed"? If so, the trial
 *      is consumed, permanently — completing or even hypothetically
 *      deleting that first exhibition does NOT restore it (see this
 *      file's own module doc and docs/PHASE_20C's Section 6 for why).
 *   2. Every other combination (Starter+active, Growth, Enterprise, or
 *      any plan while not trialing): the ONGOING capacity check — count
 *      of NON-completed exhibitions against plan.eventLimit. This is what
 *      lets an ACTIVE Starter subscription create exhibition #2 once #1 is
 *      marked completed — administratively presumed paid for via the same
 *      admin-driven activate/plan-change path Phase 20B already built, not
 *      by this phase collecting ₹14,999 (which it never does).
 */
export async function assertCanCreateExhibition(tx: Prisma.TransactionClient, organizerId: string): Promise<{ wasTrialFirstExhibition: boolean }> {
  const { subscription, plan } = await loadEntitlementContext(tx, organizerId);
  assertSubscriptionEligible(subscription, plan.name);
  if (!planAllowsExhibitions(plan)) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "exhibition",
      message: `Your ${plan.name} plan is for events without stalls. Choose Basic or a bigger plan to run an exhibition.`,
      currentUsage: 0,
      limit: 0,
      plan: plan.name,
      action: "upgrade",
    });
  }

  if (plan.code === "starter" && subscription.status === "trialing") {
    const { everCreated } = await countOrganizerEvents(tx, organizerId);
    if (everCreated >= 1) {
      throw new EntitlementError({
        code: "PLAN_LIMIT_EXCEEDED",
        resource: "exhibition",
        message: `Your Starter plan's free first exhibition has already been used. Upgrade your plan or contact an admin to create another exhibition.`,
        currentUsage: everCreated,
        limit: 1,
        plan: plan.name,
        action: "upgrade",
      });
    }
    return { wasTrialFirstExhibition: true };
  }

  if (plan.eventLimit === null) return { wasTrialFirstExhibition: false }; // Enterprise / unlimited

  const { active: activeCount } = await countOrganizerEvents(tx, organizerId);
  if (activeCount >= plan.eventLimit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "exhibition",
      message: `Your ${plan.name} plan allows ${plan.eventLimit} active event${plan.eventLimit === 1 ? "" : "s"}, and exhibitions and other events count together (drafts too). Finish or archive one, or upgrade your plan.`,
      currentUsage: activeCount,
      limit: plan.eventLimit,
      plan: plan.name,
      action: "upgrade",
    });
  }
  return { wasTrialFirstExhibition: false };
}

/** Whether a plan includes exhibitions (floor plans, stalls, exhibitors). The Events plans do not. */
/**
 * Free-plan event pages show a small "Made with ExhibitTix" link; every paid
 * plan hides it. Read-only and fails closed to "hidden" so a lookup problem
 * never adds our branding to a paying organizer's page.
 */
export async function showsMadeWithBadge(organizerId: string, client: PrismaClientOrTx = prisma): Promise<boolean> {
  try {
    const { plan } = await loadEntitlementContext(client, organizerId);
    return plan.code === "free";
  } catch {
    return false;
  }
}

export function planAllowsExhibitions(plan: Pick<Plan, "features">): boolean {
  const features = plan.features as Record<string, unknown> | null;
  return !(features && features.exhibition_management === false);
}

/**
 * Attendees one event already holds: tickets in unexpired holds (an order
 * waiting for payment keeps its holds) plus tickets of paid orders. A
 * refunded, failed or cancelled order frees its places.
 */
export async function countEventAttendees(db: Prisma.TransactionClient | typeof prisma, eventId: string, now: Date = new Date()): Promise<number> {
  const held = await db.eventTicketReservation.aggregate({
    where: { eventId, OR: [{ status: "ACTIVE", expiresAt: { gt: now } }, { order: { is: { status: "PAID" } } }] },
    _sum: { quantity: true },
  });
  return held._sum.quantity ?? 0;
}

/**
 * The plan's cap on attendees for one event (Plan.attendeePerEventLimit),
 * for every kind of event, with or without an exhibition. Call inside the
 * transaction that holds the Event row lock, before the hold is created:
 * that lock is what stops two buyers from both taking the last place.
 */
export async function assertWithinEventAttendeeLimit(tx: Prisma.TransactionClient, organizerId: string, eventId: string, adding: number, now: Date = new Date()): Promise<void> {
  // Only the cap: subscription status keeps gating exhibition tickets alone, as before.
  const { plan } = await loadEntitlementContext(tx, organizerId);
  if (plan.attendeePerEventLimit === null) return;
  // Extra attendees bought for this event raise its cap.
  const limit = plan.attendeePerEventLimit + (await eventAttendeeExtras(tx, organizerId, eventId, now));
  const count = await countEventAttendees(tx, eventId, now);
  if (count + adding > limit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "visitor",
      message: `This event has reached the ${limit.toLocaleString("en-IN")} attendees its organizer's ${plan.name} plan allows.`,
      currentUsage: count,
      limit,
      plan: plan.name,
      action: "upgrade",
    });
  }
}

/** Called immediately before an exhibitor application transitions to "approved" (exhibitions.ts's review-application PATCH) — the one place a row enters the consuming-status set. */
export async function assertCanAddExhibitor(tx: Prisma.TransactionClient, organizerId: string): Promise<void> {
  const { subscription, plan } = await loadEntitlementContext(tx, organizerId);
  assertSubscriptionEligible(subscription, plan.name);
  if (plan.exhibitorLimit === null) return;

  const count = await tx.exhibitionExhibitor.count({
    where: { exhibition: { organizerId }, status: { in: [...CONSUMING_EXHIBITOR_STATUSES] } },
  });
  if (count >= plan.exhibitorLimit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "exhibitor",
      message: `Your ${plan.name} plan allows ${plan.exhibitorLimit} exhibitors.`,
      currentUsage: count,
      limit: plan.exhibitorLimit,
      plan: plan.name,
      action: "upgrade",
    });
  }
}

/**
 * Visitor slots an organizer has used: older ticket bookings, plus Event ticket orders still pending or paid on
 * Exhibition-linked Events, plus unexpired holds not yet in an order. One number, used both to enforce the plan's
 * visitor limit (whichever checkout sells the ticket) and to show usage, so the plan screen never says "40 of 100"
 * to an organizer who is already being stopped at 100. Standalone events were never capped and are not counted.
 */
export async function countVisitorUsage(db: Prisma.TransactionClient | typeof prisma, organizerId: string, now: Date = new Date()): Promise<number> {
  const linkedEvents = { organizerId, exhibition: { isNot: null } };
  const [legacy, orders, holds] = await Promise.all([
    db.ticketBooking.count({
      where: { exhibition: { organizerId }, paymentStatus: { notIn: [...NON_CONSUMING_TICKET_STATUSES] } },
    }),
    db.eventTicketOrder.count({ where: { event: linkedEvents, status: { in: ["PAYMENT_PENDING", "PAID"] } } }),
    // A hold that already belongs to an order is counted with that order: one purchase counts once,
    // however many ticket types it covers.
    db.eventTicketReservation.count({ where: { event: linkedEvents, status: "ACTIVE", expiresAt: { gt: now }, orderId: null } }),
  ]);
  return legacy + orders + holds;
}

/**
 * Called from routes/bookings.ts immediately before reserving a new
 * TicketBooking row (inside the same locked transaction — see that
 * route's own comment for why payment/gateway creation happens afterward,
 * outside the lock). Scope: organizer-wide, across every exhibition the
 * organizer runs — see docs/PHASE_20C's Section 9 for why (Phase 20A's own
 * plan table presents this as a single flat number per plan, the same way
 * eventLimit inherently is, not "per exhibition").
 */
export async function assertCanRegisterVisitor(tx: Prisma.TransactionClient, organizerId: string): Promise<void> {
  const { subscription, plan } = await loadEntitlementContext(tx, organizerId);
  assertSubscriptionEligible(subscription, plan.name);
  if (plan.visitorLimit === null) return;

  const count = await countVisitorUsage(tx, organizerId);
  if (count >= plan.visitorLimit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "visitor",
      message: `Your ${plan.name} plan allows ${plan.visitorLimit.toLocaleString("en-IN")} visitor registrations.`,
      currentUsage: count,
      limit: plan.visitorLimit,
      plan: plan.name,
      action: "upgrade",
    });
  }
}

/**
 * The same organizer-wide visitor limit and subscription check as assertCanRegisterVisitor, for tickets sold through
 * the Event checkout (an Exhibition's Event). Called from POST /api/event-ticket-reservations inside the organizer
 * lock, before the hold is created. Counts everything that already holds a visitor slot: legacy ticket bookings plus
 * Event ticket orders still pending or paid plus unexpired reservations, so the cap is one number whichever checkout
 * sold the ticket. Only Exhibition-linked Events count and are checked (standalone events were never capped).
 */
export async function assertCanReserveExhibitionEventTicket(tx: Prisma.TransactionClient, organizerId: string, now: Date = new Date()): Promise<void> {
  const { subscription, plan } = await loadEntitlementContext(tx, organizerId);
  assertSubscriptionEligible(subscription, plan.name);
  if (plan.visitorLimit === null) return;

  const count = await countVisitorUsage(tx, organizerId, now);
  if (count >= plan.visitorLimit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "visitor",
      message: `Your ${plan.name} plan allows ${plan.visitorLimit.toLocaleString("en-IN")} visitor registrations.`,
      currentUsage: count,
      limit: plan.visitorLimit,
      plan: plan.name,
      action: "upgrade",
    });
  }
}

/**
 * Called before creating a new Stall row — three write paths reach this:
 * the nested `stalls` array in POST /api/exhibitions, the same nested
 * array in POST /api/exhibitions/:id/duplicate, and the standalone
 * POST /api/exhibitions/:id/stalls. `countToAdd` lets the two nested-array
 * call sites check the whole batch atomically instead of one at a time.
 * Scope: organizer-wide (same reasoning as visitor — see above).
 */
export async function assertCanCreateStall(tx: Prisma.TransactionClient, organizerId: string, countToAdd: number): Promise<void> {
  const { subscription, plan } = await loadEntitlementContext(tx, organizerId);
  assertSubscriptionEligible(subscription, plan.name);
  if (plan.stallLimit === null) return;
  if (countToAdd === 0) return;

  const count = await tx.stall.count({ where: { exhibition: { organizerId } } });
  if (count + countToAdd > plan.stallLimit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "stall",
      message: `Your ${plan.name} plan allows ${plan.stallLimit} stalls.`,
      currentUsage: count,
      limit: plan.stallLimit,
      plan: plan.name,
      action: "upgrade",
    });
  }
}

/**
 * Called before creating a new OrganizerMembership row (organizerMembers.ts's
 * invite endpoint — the only write path). Counts BOTH "active" and
 * "invited" rows: an invitation already commits a seat to a specific
 * person, matching how seat-based SaaS products conventionally treat
 * pending invites (Slack, GitHub, etc.) — an organizer shouldn't be able to
 * work around the limit by sending unlimited un-accepted invites. A
 * removed member has no row at all (organizerMembers.ts's DELETE actually
 * deletes the row), so no separate "removed" exclusion is needed.
 */
/**
 * Memberships that take a team seat: members, and invitations that can still be accepted. An invitation past its
 * expiry no longer holds a seat (it can be resent, which checks the limit again).
 */
export function teamSeatWhere(organizerId: string, now = new Date()): Prisma.OrganizerMembershipWhereInput {
  return {
    organizerId,
    OR: [
      { status: "active" },
      { status: "invited", OR: [{ invitationExpiresAt: null }, { invitationExpiresAt: { gte: now } }] },
    ],
  };
}

export async function assertCanInviteTeamMember(tx: Prisma.TransactionClient, organizerId: string): Promise<void> {
  const { subscription, plan } = await loadEntitlementContext(tx, organizerId);
  assertSubscriptionEligible(subscription, plan.name);
  if (plan.teamMemberLimit === null) return;

  const count = await tx.organizerMembership.count({ where: teamSeatWhere(organizerId) });
  if (count >= plan.teamMemberLimit) {
    throw new EntitlementError({
      code: "PLAN_LIMIT_EXCEEDED",
      resource: "team_member",
      message: `Your ${plan.name} plan allows ${plan.teamMemberLimit} team members.`,
      currentUsage: count,
      limit: plan.teamMemberLimit,
      plan: plan.name,
      action: "upgrade",
    });
  }
}

/**
 * Called by exhibitions.ts AFTER a successful, committed exhibition
 * creation whose entitlement check reported `wasTrialFirstExhibition`.
 * Logged once, at the moment the free trial is actually consumed — never
 * from inside the transaction itself (logAudit() writes through the
 * module-level `prisma` client, not a transaction's `tx` — see
 * subscriptionService.ts's identical reasoning for createTrialSubscription()).
 */
export async function logTrialConsumed(organizerId: string, actorUserId: string, exhibitionId: string): Promise<void> {
  await logAudit({
    actorUserId,
    action: "entitlement.trial_consumed",
    entityType: "Organizer",
    entityId: organizerId,
    metadata: { exhibitionId },
  });
}

/**
 * Called by every route's catch block when an EntitlementError is thrown —
 * i.e. an action was actually blocked. Not called for successful checks
 * (that would be exactly the "noisy audit record for every successful
 * count check" this phase's own instructions say to avoid) — only for the
 * comparatively rare case where a real commercial limit stopped something.
 */
export async function logEntitlementBlocked(organizerId: string, actorUserId: string, err: EntitlementError): Promise<void> {
  await logAudit({
    actorUserId,
    action: "entitlement.blocked",
    entityType: "Organizer",
    entityId: organizerId,
    metadata: { ...err.details },
  });
}

/**
 * Shared HTTP response for an EntitlementError, reused across every route
 * that calls an assert* function above — the exact response shape from
 * docs/PHASE_20C_PLAN_ENFORCEMENT_REPORT.md's error-contract section.
 * SUBSCRIPTION_NOT_ELIGIBLE -> 403 (the account itself can't do this,
 * regardless of usage); PLAN_LIMIT_EXCEEDED -> 409 (the request conflicts
 * with current entitlement usage, not a pure authorization failure).
 */
export function sendEntitlementError(res: Response, err: EntitlementError): Response {
  const status = err.details.code === "SUBSCRIPTION_NOT_ELIGIBLE" ? 403 : 409;
  return res.status(status).json({ error: err.details });
}

// ---------------------------------------------------------------------------
// Read-only usage summary — for the organizer-facing usage UI and the
// platform admin view. No lock, no transaction: this is a report, not a
// gate, and is never itself used to decide whether a write is allowed
// (every assert* function above always re-derives its own count).
// ---------------------------------------------------------------------------

export interface EntitlementUsage {
  resource: "exhibition" | "exhibitor" | "visitor" | "stall" | "team_member";
  currentUsage: number;
  limit: number | null;
}

export interface OrganizerEntitlementSummary {
  subscription: Subscription;
  plan: Plan;
  trialConsumed: boolean;
  usage: EntitlementUsage[];
}

export async function getOrganizerEntitlement(organizerId: string): Promise<OrganizerEntitlementSummary> {
  const { subscription, plan } = await loadEntitlementContext(prisma, organizerId);

  const [{ active: exhibitionCount, everCreated: everCreatedCount }, exhibitorCount, visitorCount, stallCount, teamMemberCount] = await Promise.all([
    countOrganizerEvents(prisma, organizerId),
    prisma.exhibitionExhibitor.count({ where: { exhibition: { organizerId }, status: { in: [...CONSUMING_EXHIBITOR_STATUSES] } } }),
    countVisitorUsage(prisma, organizerId),
    prisma.stall.count({ where: { exhibition: { organizerId } } }),
    prisma.organizerMembership.count({ where: teamSeatWhere(organizerId) }),
  ]);

  const trialConsumed = plan.code === "starter" && subscription.status === "trialing" && everCreatedCount >= 1;

  return {
    subscription,
    plan,
    trialConsumed,
    usage: [
      { resource: "exhibition", currentUsage: exhibitionCount, limit: plan.eventLimit },
      { resource: "exhibitor", currentUsage: exhibitorCount, limit: plan.exhibitorLimit },
      { resource: "visitor", currentUsage: visitorCount, limit: plan.visitorLimit },
      { resource: "stall", currentUsage: stallCount, limit: plan.stallLimit },
      { resource: "team_member", currentUsage: teamMemberCount, limit: plan.teamMemberLimit },
    ],
  };
}
