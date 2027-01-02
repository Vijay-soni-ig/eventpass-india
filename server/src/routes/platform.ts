import { FIRST_STALL_BOOKING, LIVE_STALL_BOOKING, endStallSchedules } from "../lib/stallPaymentPlans";
import { organizerSalesTotals, salesOf } from "../lib/platformSalesTotals";
import { VISITOR_WHERE, visitorCheckIns, visitorPayments, visitorPurchases, visitorTotals } from "../lib/platformVisitors";
import { exhibitionSalesOf, exhibitionSalesTotals } from "../lib/platformExhibitionSales";
import { eventTypeSales, exhibitionTicketTypeSold } from "../lib/organizerTicketTypes";
import { listVisitors } from "../lib/organizerVisitors";
import { syncLegacyTicketTypeToEventTicketType } from "../lib/eventMapping";
import { Router, type Response } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import platformEventReviewsRouter from "./platformEventReviews";
import platformEventCancellationRouter, { exhibitionModerationRouter } from "./platformEventCancellation";
import { getPlatformDashboard, getExhibitionAnalytics } from "../lib/analyticsService";
import { logAudit } from "../lib/audit";
import { enqueueNotificationIntent } from "../lib/notificationOutboxService";
import { dateRangeEnd, dateString } from "../lib/validation";
import { activateSubscription, cancelSubscription, expireSubscription, changePlan, SubscriptionError } from "../lib/subscriptionService";
import { getOrganizerEntitlement } from "../lib/entitlementService";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { reconcilePayments, recoverProviderOrders, reconcileProviderRefunds } from "../lib/paymentReconciliation";
import { productsSchema } from "../lib/exhibitorProducts";
import { httpUrlOrEmpty } from "../lib/httpUrl";
import exhibitorKycReviewRouter from "./platformExhibitorKyc";
import platformPlanPurchasesRouter from "./platformPlanPurchases";
import platformReportsRouter from "./platformReports";
import platformPricingRouter from "./platformPricing";
import platformPayoutsRouter from "./platformPayouts";
import platformPlansRouter from "./platformPlans";
import platformMoneyRouter from "./platformMoney";
import platformAdminsRouter from "./platformAdmins";
import platformUsersRouter from "./platformUsers";
import platformLookupRouter from "./platformLookup";
import platformBroadcastsRouter from "./platformBroadcasts";
import platformNotificationLogRouter from "./platformNotificationLog";
import platformVenuesRouter from "./platformVenues";
import platformSitePagesRouter from "./platformSitePages";
import platformCommentReportsRouter from "./platformCommentReports";
import { holdEventsForSuspendedOrganizer, releaseEventsHeldBySuspension, notifyOrganizerSuspension } from "../lib/organizerSuspension";

import { aiKeyReady, aiSpentPaise } from "../lib/ai/gateway";

const router = Router();

// Platform admin routes never go through organizerIdsWithPermission /
// exhibitorBusinessIdsWithPermission or any other tenant-membership
// helper — they query Prisma directly. That's deliberate: a platform admin
// very likely has zero OrganizerMembership/ExhibitorMembership rows of
// their own, and routing through those helpers would (correctly, for a
// normal user) return an empty scope. Gating is requirePlatformAdmin only.
router.use(requireAuth, requirePlatformAdmin);

// -------- Dashboard --------

router.use("/exhibitors", exhibitorKycReviewRouter);
router.use("/events", platformEventCancellationRouter);
router.use("/event-reviews", platformEventReviewsRouter);
router.use("/comment-reports", platformCommentReportsRouter);
router.use("/exhibitions", exhibitionModerationRouter);
router.use("/plan-purchases", platformPlanPurchasesRouter);
router.use("/reports", platformReportsRouter);
router.use("/pricing-versions", platformPricingRouter);
router.use("/payouts", platformPayoutsRouter);
router.use("/plan-catalogue", platformPlansRouter);
router.use("/money", platformMoneyRouter);
router.use("/admins", platformAdminsRouter);
router.use("/users", platformUsersRouter);
router.use("/lookup", platformLookupRouter);
router.use("/broadcasts", platformBroadcastsRouter);
router.use("/notification-log", platformNotificationLogRouter);
router.use("/venues", platformVenuesRouter);
router.use("/site-pages", platformSitePagesRouter);

const dashboardQuerySchema = z.object({
  from: dateString.optional(),
  to: dateString.optional(),
  granularity: z.enum(["day", "week", "month"]).default("day"),
});

router.get("/dashboard", async (req, res) => {
  const parsed = dashboardQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from ? new Date(parsed.data.from) : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);

  const metrics = await getPlatformDashboard({ from, to, granularity: parsed.data.granularity });
  res.json(metrics);
});

// -------- Organizers (also serves as "Organizations" — this schema has no
// separate Organization entity distinct from Organizer, so rather than
// invent a parallel fake one, both nav sections point at this same data) --

const listQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  suspended: z.enum(["true", "false"]).optional(),
  kycStatus: z.enum(["pending", "verified"]).optional(),
  subscriptionStatus: z.enum(["trialing", "active", "cancelled", "expired", "inactive"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

interface OrganizerListRow {
  id: string;
  name: string;
  kycStatus: string;
  bankVerified: boolean;
  suspended: boolean;
  suspendedReason: string | null;
  suspendedAt: Date | null;
  createdAt: Date;
  team_count: number;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  subscription_status: string | null;
  plan_name: string | null;
  last_active: Date | null;
}

// One enriched query (a handful of one-row-per-organizer CTEs LEFT JOINed
// onto the organizer list, never a per-row round trip) rather than N+1 —
// this list is meant to scale past a handful of dev-seed organizers.
router.get("/organizers", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, suspended, kycStatus, subscriptionStatus, page, limit } = parsed.data;

  const rows = await prisma.$queryRaw<OrganizerListRow[]>`
    WITH target_organizers AS (
      SELECT o.id, o.name, o."kycStatus", o."bankVerified", o.suspended, o."suspendedReason",
        o."suspendedAt", o."createdAt", latest_sub.status AS subscription_status, p.name AS plan_name
      FROM organizers o
      LEFT JOIN LATERAL (
        SELECT s.status, s."planId"
        FROM subscriptions s
        WHERE s."organizerId" = o.id
        ORDER BY s."createdAt" DESC
        LIMIT 1
      ) latest_sub ON true
      LEFT JOIN plans p ON p.id = latest_sub."planId"
      WHERE (${search ?? null}::text IS NULL OR o.name ILIKE '%' || ${search ?? null}::text || '%')
        AND (${suspended ?? null}::text IS NULL OR o.suspended = (${suspended ?? null}::text = 'true'))
        AND (${kycStatus ?? null}::text IS NULL OR o."kycStatus"::text = ${kycStatus ?? null}::text)
        AND (${subscriptionStatus ?? null}::text IS NULL OR latest_sub.status::text = ${subscriptionStatus ?? null}::text)
      ORDER BY o."createdAt" DESC
      LIMIT ${limit} OFFSET ${(page - 1) * limit}
    ),
    team_counts AS (
      SELECT om."organizerId" AS organizer_id, COUNT(*) FILTER (WHERE om.status = 'active')::int AS team
      FROM organizer_memberships om JOIN target_organizers t ON t.id = om."organizerId"
      GROUP BY om."organizerId"
    ),
    owner_contact AS (
      SELECT DISTINCT ON (om."organizerId") om."organizerId" AS organizer_id,
        u."fullName" AS contact_name, u.email AS contact_email, u.phone AS contact_phone
      FROM organizer_memberships om
      JOIN target_organizers t ON t.id = om."organizerId"
      JOIN users u ON u.id = om."userId"
      WHERE om.status = 'active'
      ORDER BY om."organizerId", (CASE om.role WHEN 'owner' THEN 0 ELSE 1 END), om."createdAt" ASC
    ),
    last_active AS (
      SELECT al."entityId" AS organizer_id, MAX(al."createdAt") AS last_active
      FROM audit_logs al
      JOIN target_organizers t ON t.id = al."entityId"
      WHERE al."entityType" = 'Organizer' AND al."entityId" IS NOT NULL
      GROUP BY al."entityId"
    )
    SELECT o.id, o.name, o."kycStatus", o."bankVerified", o.suspended, o."suspendedReason", o."suspendedAt", o."createdAt",
      COALESCE(tc.team, 0) AS team_count,
      oc.contact_name, oc.contact_email, oc.contact_phone,
      o.subscription_status,
      o.plan_name,
      la.last_active
    FROM target_organizers o
    LEFT JOIN team_counts tc ON tc.organizer_id = o.id
    LEFT JOIN owner_contact oc ON oc.organizer_id = o.id
    LEFT JOIN last_active la ON la.organizer_id = o.id
    ORDER BY o."createdAt" DESC
  `;

  const countRows = await prisma.$queryRaw<Array<{ total: bigint }>>`
    SELECT COUNT(*)::bigint AS total
    FROM organizers o
    LEFT JOIN LATERAL (
      SELECT s.status
      FROM subscriptions s
      WHERE s."organizerId" = o.id
      ORDER BY s."createdAt" DESC
      LIMIT 1
    ) latest_sub ON true
    WHERE (${search ?? null}::text IS NULL OR o.name ILIKE '%' || ${search ?? null}::text || '%')
      AND (${suspended ?? null}::text IS NULL OR o.suspended = (${suspended ?? null}::text = 'true'))
      AND (${kycStatus ?? null}::text IS NULL OR o."kycStatus"::text = ${kycStatus ?? null}::text)
      AND (${subscriptionStatus ?? null}::text IS NULL OR latest_sub.status::text = ${subscriptionStatus ?? null}::text)
  `;

  // Sales and counts across every event type, net of refunds (see platformSalesTotals).
  const totals = await organizerSalesTotals(rows.map((r) => r.id));
  const organizers = rows.map((r) => ({
    id: r.id,
    name: r.name,
    kycStatus: r.kycStatus,
    bankVerified: r.bankVerified,
    suspended: r.suspended,
    suspendedReason: r.suspendedReason,
    suspendedAt: r.suspendedAt,
    createdAt: r.createdAt,
    // "exhibitions" kept as the key for existing clients; it counts every event the organizer runs.
    _count: { exhibitions: salesOf(totals, r.id).events, memberships: r.team_count },
    contact: { name: r.contact_name, email: r.contact_email, phone: r.contact_phone },
    exhibitorsCount: salesOf(totals, r.id).exhibitors,
    visitorsCount: salesOf(totals, r.id).visitors,
    ticketRevenue: salesOf(totals, r.id).ticketRevenue,
    stallRevenue: salesOf(totals, r.id).stallRevenue,
    subscription: r.subscription_status ? { status: r.subscription_status, planName: r.plan_name } : null,
    lastActive: r.last_active,
  }));

  res.json({ organizers, total: Number(countRows[0]?.total ?? 0), page, pageSize: limit });
});

router.get("/organizers/:id", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({
    where: { id: req.params.id },
    include: { _count: { select: { memberships: true } } },
  });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });
  // "exhibitions" kept as the key for existing clients; like the Organizers list, it counts every event
  // (conferences, workshops... and the Event behind each exhibition) that isn't archived.
  const events = await prisma.event.count({ where: { organizerId: organizer.id, archivedAt: null } });
  res.json({ organizer: { ...organizer, _count: { ...organizer._count, exhibitions: events } } });
});

const organizerProfileSchema = z.object({
  name: z.string().min(1).optional(),
  businessType: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  gst: z.string().nullable().optional(),
  pan: z.string().nullable().optional(),
  website: httpUrlOrEmpty(500).nullable().optional(),
});

router.patch("/organizers/:id", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = organizerProfileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "No fields to update" });

  const existing = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Organizer not found" });

  const organizer = await prisma.organizer.update({ where: { id: existing.id }, data: parsed.data });

  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.organizer_updated",
    entityType: "Organizer",
    entityId: organizer.id,
    metadata: { before: organizerProfileSchema.parse(existing), after: parsed.data },
  });

  res.json({ organizer });
});

const kycSchema = z.object({ verified: z.boolean(), reason: z.string().trim().min(5, "Say why, so the decision can be checked later").max(500) });

router.patch("/organizers/:id/kyc", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = kycSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const existing = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Organizer not found" });

  const organizer = await prisma.organizer.update({
    where: { id: existing.id },
    data: { kycStatus: parsed.data.verified ? "verified" : "pending" },
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: parsed.data.verified ? "platform.organizer_kyc_verified" : "platform.organizer_kyc_reverted",
    entityType: "Organizer",
    entityId: organizer.id,
    metadata: { previousStatus: existing.kycStatus, reason: parsed.data.reason },
  });

  res.json({ organizer });
});

const suspendSchema = z.object({ suspended: z.boolean(), reason: z.string().optional() });

router.patch("/organizers/:id/suspend", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = suspendSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (parsed.data.suspended && (parsed.data.reason ?? "").trim().length < 5) {
    return res.status(400).json({ error: "Say why this organizer is being suspended (at least 5 characters)." });
  }

  const existing = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Organizer not found" });

  const organizer = await prisma.organizer.update({
    where: { id: existing.id },
    data: {
      suspended: parsed.data.suspended,
      suspendedReason: parsed.data.suspended ? (parsed.data.reason ?? null) : null,
      suspendedAt: parsed.data.suspended ? new Date() : null,
    },
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: parsed.data.suspended ? "platform.organizer_suspended" : "platform.organizer_activated",
    entityType: "Organizer",
    entityId: organizer.id,
    metadata: { reason: parsed.data.reason },
  });

  // Live events go off sale with the organizer, and come back only if the suspension is what paused them.
  const eventsHeld = parsed.data.suspended ? await holdEventsForSuspendedOrganizer(organizer.id, req.user!.id, parsed.data.reason!.trim()) : 0;
  const eventsReleased = parsed.data.suspended ? 0 : await releaseEventsHeldBySuspension(organizer.id, req.user!.id);

  await notifyOrganizerSuspension(parsed.data.suspended ? "ORGANIZER_SUSPENDED" : "ORGANIZER_REACTIVATED", organizer.id, req.user!.id, parsed.data.suspended ? parsed.data.reason!.trim() : null);

  res.json({ organizer, eventsHeld, eventsReleased });
});

router.get("/organizers/:id/exhibitions", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const exhibitions = await prisma.exhibition.findMany({
    where: { organizerId: organizer.id },
    include: {
      _count: { select: { stallBookings: true, stalls: true } },
      event: {
        select: {
          _count: { select: { ticketOrders: true } },
          id: true,
          title: true,
          description: true,
          startDate: true,
          endDate: true,
          timezone: true,
          venue: true,
          city: true,
          coverImageUrl: true,
          refundPolicy: true,
          terms: true,
          createdAt: true,
          updatedAt: true,
          status: true,
          visibility: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json({
    exhibitions: exhibitions.map(({ event, ...exhibition }) => ({
      ...exhibition,
      // Visitor tickets are sold on the exhibition's linked Event.
      _count: { ...exhibition._count, ticketOrders: event?._count.ticketOrders ?? 0 },
      ...(event
        ? {
            eventId: event.id,
            name: event.title,
            description: event.description,
            startDate: event.startDate,
            endDate: event.endDate,
            venue: event.venue,
            city: event.city,
            coverImageUrl: event.coverImageUrl,
            refundPolicy: event.refundPolicy,
            terms: event.terms,
            createdAt: event.createdAt,
            updatedAt: event.updatedAt,
            status:
              event.status === "DRAFT"
                ? "draft"
                : event.status === "PUBLISHED"
                ? "live"
                : event.status === "PAUSED"
                ? "paused"
                : event.status === "COMPLETED"
                ? "completed"
                : event.status.toLowerCase(),
            visibility: event.visibility,
          }
        : { eventId: null }),
    })),
  });
});

router.get("/organizers/:id/team", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const members = await prisma.organizerMembership.findMany({
    where: { organizerId: organizer.id },
    include: { user: { select: { id: true, fullName: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  res.json({ members });
});

router.get("/organizers/:id/usage", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const exhibitionScope = { organizerId: organizer.id };
  const [exhibitionsCount, activeExhibitionsCount, teamMemberCount, stallBookingsCount, totals] =
    await Promise.all([
      // Counted by Event (every event type), not Exhibition, so conferences,
      // workshops and seminars are included. The response keys keep their
      // legacy "exhibitions" names for existing clients.
      prisma.event.count({ where: { organizerId: organizer.id } }),
      prisma.event.count({ where: { organizerId: organizer.id, status: "PUBLISHED" } }),
      prisma.organizerMembership.count({ where: { organizerId: organizer.id, status: "active" } }),
      prisma.stallBooking.count({ where: { exhibition: exhibitionScope, paymentStatus: { in: ["paid", "partially_refunded"] }, AND: [FIRST_STALL_BOOKING, LIVE_STALL_BOOKING] } }),
      organizerSalesTotals([organizer.id]),
    ]);
  const sales = salesOf(totals, organizer.id);

  res.json({
    exhibitionsCount,
    activeExhibitionsCount,
    teamMemberCount,
    // Tickets sold, and what buyers paid less refunds.
    ticketBookingsCount: sales.ticketsSold,
    stallBookingsCount,
    ticketRevenue: sales.ticketRevenue,
  });
});

// -------- Subscription (Phase 20B) --------
//
// Platform-admin view/management of one organizer's subscription. Reads
// real Plan/Subscription data — this used to unconditionally return
// {hasSubscriptionSystem: false} before Phase 20B; that stub is gone now
// that the lifecycle is real, but plan-limit ENFORCEMENT remains exactly
// as deferred as it always was (Phase 20C) — this route only reports and
// transitions subscription state, it never gates any other route's
// behavior.

router.get("/organizers/:id/subscription", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const subscription = await prisma.subscription.findFirst({
    where: { organizerId: organizer.id },
    include: { plan: true },
    orderBy: { createdAt: "desc" },
  });

  // Phase 20C: usage vs. limits, so a platform admin can see exactly why
  // an organizer is (or isn't) blocked, without a separate billing console.
  const entitlement = subscription ? await getOrganizerEntitlement(organizer.id) : null;

  res.json({ subscription, usage: entitlement?.usage ?? null, trialConsumed: entitlement?.trialConsumed ?? null });
});

router.get("/plans", async (_req, res) => {
  const plans = await prisma.plan.findMany({ where: { active: true }, orderBy: { price: "asc" } });
  res.json({ plans });
});

// -------- Cross-organizer subscriptions list (Phase: platform Subscriptions page) --------
//
// Every organizer gets exactly one Starter trial Subscription at bootstrap
// (see subscriptionService.ts), so "one row per organizer, latest
// subscription" is the correct cross-tenant view — this is the same
// Subscription/Plan data the per-organizer subscription routes above
// already expose, just aggregated across every organizer instead of one.
// Mutating a subscription still goes through the existing per-organizer
// activate/cancel/expire/change-plan routes above — this endpoint is
// read-only.

const subscriptionsQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(["trialing", "active", "cancelled", "expired", "inactive"]).optional(),
  expiringSoon: z.enum(["true"]).optional(),
  planId: z.string().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

interface PlatformSubscriptionPageRow {
  organizer_id: string;
  organizer_name: string;
  suspended: boolean;
  subscription_id: string | null;
}
interface PlatformSubscriptionSummaryRow {
  active: bigint;
  trialing: bigint;
  expiring_soon: bigint;
  expired: bigint;
  cancelled: bigint;
  inactive: bigint;
  no_plan: bigint;
  paying: bigint;
  free: bigint;
  mrr: Prisma.Decimal | number | string;
}
interface PlatformSubscriptionUsageRow {
  organizer_id: string;
  exhibition_count: number;
  ever_created_count: number;
  exhibitor_count: number;
  visitor_count: number;
  stall_count: number;
  team_member_count: number;
}

router.get("/subscriptions", async (req, res) => {
  const parsed = subscriptionsQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const { search, status, expiringSoon, planId, page, limit } = parsed.data;
  const now = new Date();
  const soonHorizon = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const statusFilter = status ?? null;
  const expiringFilter = expiringSoon === "true";

  // The latest subscription is resolved once per organizer in SQL. Filtering,
  // counting and pagination happen in PostgreSQL before any row reaches Node.
  const [pageRows, summaryRows] = await Promise.all([
    prisma.$queryRaw<PlatformSubscriptionPageRow[]>`
      WITH latest_sub AS (
        SELECT DISTINCT ON (s."organizerId")
          s.id, s."organizerId" AS organizer_id, s."planId" AS plan_id, s.status, s."trialEndsAt", s."currentPeriodEnd"
        FROM subscriptions s
        ORDER BY s."organizerId", s."createdAt" DESC
      )
      SELECT o.id AS organizer_id, o.name AS organizer_name, o.suspended,
        ls.id AS subscription_id
      FROM organizers o
      LEFT JOIN latest_sub ls ON ls.organizer_id = o.id
      WHERE (${search ?? null}::text IS NULL OR o.name ILIKE '%' || ${search ?? null}::text || '%')
        AND (${statusFilter}::text IS NULL OR ls.status::text = ${statusFilter}::text)
        AND (${planId ?? null}::text IS NULL OR ls.plan_id = ${planId ?? null}::text)
        AND (NOT ${expiringFilter}::boolean OR (
          ls.status::text IN ('active', 'trialing')
          AND (CASE WHEN ls.status = 'trialing' THEN ls."trialEndsAt" ELSE ls."currentPeriodEnd" END) >= ${now}
          AND (CASE WHEN ls.status = 'trialing' THEN ls."trialEndsAt" ELSE ls."currentPeriodEnd" END) <= ${soonHorizon}
        ))
      ORDER BY o."createdAt" DESC, o.id
      LIMIT ${limit} OFFSET ${(page - 1) * limit}
    `,
    // KPI cards intentionally summarize the search result across all statuses,
    // independent of the selected table status/expiry filter.
    prisma.$queryRaw<PlatformSubscriptionSummaryRow[]>`
      WITH latest_sub AS (
        SELECT DISTINCT ON (s."organizerId")
          s."organizerId" AS organizer_id, s.status, s."trialEndsAt", s."currentPeriodEnd", p.code, p.price, p."billingInterval"
        FROM subscriptions s
        JOIN plans p ON p.id = s."planId"
        ORDER BY s."organizerId", s."createdAt" DESC
      )
      SELECT
        COUNT(*) FILTER (WHERE ls.status = 'active')::bigint AS active,
        COUNT(*) FILTER (WHERE ls.status = 'trialing')::bigint AS trialing,
        COUNT(*) FILTER (WHERE ls.status IN ('active', 'trialing')
          AND (CASE WHEN ls.status = 'trialing' THEN ls."trialEndsAt" ELSE ls."currentPeriodEnd" END) >= ${now}
          AND (CASE WHEN ls.status = 'trialing' THEN ls."trialEndsAt" ELSE ls."currentPeriodEnd" END) <= ${soonHorizon})::bigint AS expiring_soon,
        COUNT(*) FILTER (WHERE ls.status = 'expired')::bigint AS expired,
        COUNT(*) FILTER (WHERE ls.status = 'cancelled')::bigint AS cancelled,
        COUNT(*) FILTER (WHERE ls.status = 'inactive')::bigint AS inactive,
        COUNT(*) FILTER (WHERE ls.status IS NULL)::bigint AS no_plan,
        COUNT(*) FILTER (WHERE ls.status = 'active' AND ls.code <> 'free')::bigint AS paying,
        COUNT(*) FILTER (WHERE ls.status IN ('active', 'trialing') AND ls.code = 'free')::bigint AS free,
        -- Recurring revenue is what paying subscriptions bring in: a trial has not paid anything yet.
        ROUND(COALESCE(SUM(CASE
          WHEN ls.status = 'active' AND ls."billingInterval" = 'monthly' THEN ls.price
          WHEN ls.status = 'active' AND ls."billingInterval" = 'yearly' THEN ls.price / 12
          ELSE 0
        END), 0), 2) AS mrr
      FROM organizers o
      LEFT JOIN latest_sub ls ON ls.organizer_id = o.id
      WHERE (${search ?? null}::text IS NULL OR o.name ILIKE '%' || ${search ?? null}::text || '%')
    `,
  ]);

  const countRows = await prisma.$queryRaw<Array<{ total: bigint }>>`
    WITH latest_sub AS (
      SELECT DISTINCT ON (s."organizerId")
        s."organizerId" AS organizer_id, s."planId" AS plan_id, s.status, s."trialEndsAt", s."currentPeriodEnd"
      FROM subscriptions s
      ORDER BY s."organizerId", s."createdAt" DESC
    )
    SELECT COUNT(*)::bigint AS total
    FROM organizers o
    LEFT JOIN latest_sub ls ON ls.organizer_id = o.id
    WHERE (${search ?? null}::text IS NULL OR o.name ILIKE '%' || ${search ?? null}::text || '%')
      AND (${statusFilter}::text IS NULL OR ls.status::text = ${statusFilter}::text)
      AND (${planId ?? null}::text IS NULL OR ls.plan_id = ${planId ?? null}::text)
      AND (NOT ${expiringFilter}::boolean OR (
        ls.status::text IN ('active', 'trialing')
        AND (CASE WHEN ls.status = 'trialing' THEN ls."trialEndsAt" ELSE ls."currentPeriodEnd" END) >= ${now}
        AND (CASE WHEN ls.status = 'trialing' THEN ls."trialEndsAt" ELSE ls."currentPeriodEnd" END) <= ${soonHorizon}
      ))
  `;

  const subscriptionIds = pageRows.map((row) => row.subscription_id).filter((id): id is string => !!id);
  const organizerIds = pageRows.map((row) => row.organizer_id);
  const [subscriptions, usageRows] = await Promise.all([
    subscriptionIds.length
      ? prisma.subscription.findMany({ where: { id: { in: subscriptionIds } }, include: { plan: true } })
      : Promise.resolve([]),
    organizerIds.length
      ? prisma.$queryRaw<PlatformSubscriptionUsageRow[]>`
          WITH requested AS (SELECT unnest(${organizerIds}::text[]) AS organizer_id),
          exhibition_usage AS (
            SELECT e."organizerId" AS organizer_id,
              COUNT(*) FILTER (WHERE e.status NOT IN ('completed', 'cancelled'))::int AS exhibition_count,
              COUNT(*)::int AS ever_created_count
            FROM exhibitions e JOIN requested r ON r.organizer_id = e."organizerId"
            GROUP BY e."organizerId"
          ),
          exhibitor_usage AS (
            SELECT e."organizerId" AS organizer_id, COUNT(*)::int AS exhibitor_count
            FROM exhibition_exhibitors ee JOIN exhibitions e ON e.id = ee."exhibitionId"
            JOIN requested r ON r.organizer_id = e."organizerId"
            WHERE ee.status IN ('approved', 'stall_pending', 'stall_reserved', 'payment_pending', 'confirmed')
            GROUP BY e."organizerId"
          ),
          -- The same count the visitor limit is enforced with (countVisitorUsage): pending or paid Event ticket
          -- orders and unexpired holds on Exhibition-linked Events.
          visitor_usage AS (
            SELECT organizer_id, SUM(n)::int AS visitor_count FROM (
              SELECT ev."organizerId" AS organizer_id, COUNT(*) AS n
              FROM event_ticket_orders o JOIN events ev ON ev.id = o."eventId"
              JOIN exhibitions x ON x."eventId" = ev.id
              JOIN requested r ON r.organizer_id = ev."organizerId"
              WHERE o.status IN ('PAYMENT_PENDING', 'PAID')
              GROUP BY ev."organizerId"
              UNION ALL
              SELECT ev."organizerId", COUNT(*)
              FROM event_ticket_reservations h JOIN events ev ON ev.id = h."eventId"
              JOIN exhibitions x ON x."eventId" = ev.id
              JOIN requested r ON r.organizer_id = ev."organizerId"
              WHERE h.status = 'ACTIVE' AND h."expiresAt" > NOW() AND h."orderId" IS NULL
              GROUP BY ev."organizerId"
            ) parts GROUP BY organizer_id
          ),
          stall_usage AS (
            SELECT e."organizerId" AS organizer_id, COUNT(*)::int AS stall_count
            FROM stalls s JOIN exhibitions e ON e.id = s."exhibitionId"
            JOIN requested r ON r.organizer_id = e."organizerId"
            GROUP BY e."organizerId"
          ),
          team_usage AS (
            SELECT om."organizerId" AS organizer_id, COUNT(*)::int AS team_member_count
            FROM organizer_memberships om JOIN requested r ON r.organizer_id = om."organizerId"
            -- Same seats as teamSeatWhere: members and invitations that can still be accepted.
            WHERE om.status = 'active' OR om."invitationExpiresAt" IS NULL OR om."invitationExpiresAt" >= NOW()
            GROUP BY om."organizerId"
          )
          SELECT r.organizer_id,
            COALESCE(eu.exhibition_count, 0)::int AS exhibition_count,
            COALESCE(eu.ever_created_count, 0)::int AS ever_created_count,
            COALESCE(xu.exhibitor_count, 0)::int AS exhibitor_count,
            COALESCE(vu.visitor_count, 0)::int AS visitor_count,
            COALESCE(su.stall_count, 0)::int AS stall_count,
            COALESCE(tu.team_member_count, 0)::int AS team_member_count
          FROM requested r
          LEFT JOIN exhibition_usage eu ON eu.organizer_id = r.organizer_id
          LEFT JOIN exhibitor_usage xu ON xu.organizer_id = r.organizer_id
          LEFT JOIN visitor_usage vu ON vu.organizer_id = r.organizer_id
          LEFT JOIN stall_usage su ON su.organizer_id = r.organizer_id
          LEFT JOIN team_usage tu ON tu.organizer_id = r.organizer_id
        `
      : Promise.resolve([]),
  ]);

  const subscriptionsById = new Map(subscriptions.map((sub) => [sub.id, sub]));
  const usageByOrganizer = new Map(usageRows.map((row) => [row.organizer_id, row]));
  const rows = pageRows.map((organizer) => {
    const subscription = organizer.subscription_id ? subscriptionsById.get(organizer.subscription_id) ?? null : null;
    const usageRow = usageByOrganizer.get(organizer.organizer_id);
    const usage = subscription && usageRow
      ? [
          { resource: "exhibition" as const, currentUsage: usageRow.exhibition_count, limit: subscription.plan.eventLimit === null ? null : Math.max(subscription.plan.eventLimit, subscription.eventLimitOverride ?? 0) },
          { resource: "exhibitor" as const, currentUsage: usageRow.exhibitor_count, limit: subscription.plan.exhibitorLimit },
          { resource: "visitor" as const, currentUsage: usageRow.visitor_count, limit: subscription.plan.visitorLimit },
          { resource: "stall" as const, currentUsage: usageRow.stall_count, limit: subscription.plan.stallLimit },
          { resource: "team_member" as const, currentUsage: usageRow.team_member_count, limit: subscription.plan.teamMemberLimit },
        ]
      : null;
    return {
      organizerId: organizer.organizer_id,
      organizerName: organizer.organizer_name,
      suspended: organizer.suspended,
      subscription,
      usage,
    };
  });

  const summary = summaryRows[0];
  res.json({
    summary: {
      active: Number(summary?.active ?? 0),
      trialing: Number(summary?.trialing ?? 0),
      expiringSoon: Number(summary?.expiring_soon ?? 0),
      expired: Number(summary?.expired ?? 0),
      cancelled: Number(summary?.cancelled ?? 0),
      inactive: Number(summary?.inactive ?? 0),
      noPlan: Number(summary?.no_plan ?? 0),
      paying: Number(summary?.paying ?? 0),
      free: Number(summary?.free ?? 0),
      mrr: Number(summary?.mrr ?? 0),
    },
    subscriptions: rows,
    total: Number(countRows[0]?.total ?? 0),
    page,
    pageSize: limit,
  });
});

// Phase 20D: unified with entitlementService.ts's structured error shape
// ({error: {code, message, ...}}) rather than the flat {error: "string",
// code: "..."} shape this route used before — the two commercial error
// families (subscription lifecycle vs. entitlement) now look identical to
// any frontend consumer, and both are handled by the same apiClient.ts
// extraction logic (a plain string OR an object with its own .message).
function handleSubscriptionError(res: Response, err: unknown) {
  if (err instanceof SubscriptionError) {
    const status = err.code === "SUBSCRIPTION_NOT_FOUND" || err.code === "PLAN_NOT_FOUND" ? 404 : 400;
    return res.status(status).json({ error: { code: err.code, message: err.message } });
  }
  throw err;
}

const changePlanSchema = z.object({ planId: z.string() });

router.patch("/organizers/:id/subscription/plan", platformAdminMutationRateLimit, async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const subscription = await prisma.subscription.findFirst({ where: { organizerId: organizer.id }, orderBy: { createdAt: "desc" } });
  if (!subscription) return res.status(404).json({ error: "This organizer has no subscription yet" });

  const parsed = changePlanSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  try {
    const updated = await changePlan({ subscriptionId: subscription.id, newPlanId: parsed.data.planId, actorUserId: req.user!.id });
    res.json({ subscription: updated });
  } catch (err) {
    handleSubscriptionError(res, err);
  }
});

const activateSchema = z.object({ currentPeriodStart: dateString.optional(), currentPeriodEnd: dateString.optional() });

router.post("/organizers/:id/subscription/activate", platformAdminMutationRateLimit, async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const subscription = await prisma.subscription.findFirst({ where: { organizerId: organizer.id }, orderBy: { createdAt: "desc" } });
  if (!subscription) return res.status(404).json({ error: "This organizer has no subscription yet" });

  const parsed = activateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  try {
    const updated = await activateSubscription({
      subscriptionId: subscription.id,
      actorUserId: req.user!.id,
      currentPeriodStart: parsed.data.currentPeriodStart ? new Date(parsed.data.currentPeriodStart) : undefined,
      currentPeriodEnd: parsed.data.currentPeriodEnd ? new Date(parsed.data.currentPeriodEnd) : undefined,
    });
    res.json({ subscription: updated });
  } catch (err) {
    handleSubscriptionError(res, err);
  }
});

router.post("/organizers/:id/subscription/cancel", platformAdminMutationRateLimit, async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const subscription = await prisma.subscription.findFirst({ where: { organizerId: organizer.id }, orderBy: { createdAt: "desc" } });
  if (!subscription) return res.status(404).json({ error: "This organizer has no subscription yet" });

  try {
    const updated = await cancelSubscription({ subscriptionId: subscription.id, actorUserId: req.user!.id });
    res.json({ subscription: updated });
  } catch (err) {
    handleSubscriptionError(res, err);
  }
});

router.post("/organizers/:id/subscription/expire", platformAdminMutationRateLimit, async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const subscription = await prisma.subscription.findFirst({ where: { organizerId: organizer.id }, orderBy: { createdAt: "desc" } });
  if (!subscription) return res.status(404).json({ error: "This organizer has no subscription yet" });

  try {
    const updated = await expireSubscription({ subscriptionId: subscription.id, actorUserId: req.user!.id });
    res.json({ subscription: updated });
  } catch (err) {
    handleSubscriptionError(res, err);
  }
});

router.get("/organizers/:id/exhibitors", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const participations = await prisma.exhibitionExhibitor.findMany({
    where: { exhibition: { organizerId: organizer.id } },
    include: {
      business: { select: { id: true, companyName: true, kycStatus: true } },
      exhibition: { select: { id: true, name: true } },
      stalls: { select: { id: true, code: true, status: true, price: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json({ participations });
});

router.get("/organizers/:id/payments", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const payments = await prisma.payment.findMany({
    // Every payment tied to this organizer: Event checkout orders, stalls and the organizer's own plan purchases.
    where: {
      OR: [
        { eventTicketOrder: { event: { organizerId: organizer.id } } },
        { stallBooking: { exhibition: { organizerId: organizer.id } } },
        { planPurchase: { organizerId: organizer.id } },
        { addOnPurchase: { organizerId: organizer.id } },
      ],
    },
    include: {
      stallBooking: { select: { id: true, exhibition: { select: { name: true } } } },
      eventTicketOrder: { select: { id: true, event: { select: { title: true, exhibition: { select: { name: true } } } } } },
      planPurchase: { select: { id: true, plan: { select: { name: true } }, organizer: { select: { name: true } } } },
      addOnPurchase: { select: { id: true, kind: true, quantityAdded: true, organizer: { select: { name: true } } } },
      homepageBanner: { select: { id: true, event: { select: { title: true } } } },
      featuredListing: { select: { id: true, event: { select: { title: true } }, exhibitorBusiness: { select: { companyName: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  res.json({ payments: payments.map((payment) => ({ ...payment, ...describePayment(payment) })) });
});

router.get("/organizers/:id/audit", async (req, res) => {
  const organizer = await prisma.organizer.findUnique({ where: { id: req.params.id } });
  if (!organizer) return res.status(404).json({ error: "Organizer not found" });

  const memberUserIds = (
    await prisma.organizerMembership.findMany({ where: { organizerId: organizer.id }, select: { userId: true } })
  )
    .map((m) => m.userId)
    .filter((id): id is string => !!id);

  const logs = await prisma.auditLog.findMany({
    where: {
      OR: [
        { entityType: "Organizer", entityId: organizer.id },
        ...(memberUserIds.length ? [{ actorUserId: { in: memberUserIds } }] : []),
      ],
    },
    include: { actorUser: { select: { email: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json({ logs });
});

// -------- Cross-tenant read-only views + entity detail management --------

const exhibitionsListQuerySchema = z.object({
  search: z.string().optional(),
  organizerId: z.string().optional(),
  city: z.string().optional(),
  status: z.enum(["draft", "live", "paused", "completed"]).optional(),
});

interface ExhibitionListRow {
  id: string;
  event_id: string | null;
  name: string;
  city: string | null;
  venue: string | null;
  startDate: Date | null;
  endDate: Date | null;
  status: string;
  createdAt: Date;
  organizer_id: string;
  organizer_name: string;
  total_stalls: number;
  booked_stalls: number;
  exhibitors_count: number;
}

router.get("/exhibitions", async (req, res) => {
  const parsed = exhibitionsListQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, organizerId, city, status } = parsed.data;

  const rows = await prisma.$queryRaw<ExhibitionListRow[]>`
    WITH stall_stats AS (
      SELECT "exhibitionId" AS exhibition_id, COUNT(*)::int AS total_stalls,
        COUNT(*) FILTER (WHERE status IN ('reserved', 'sold'))::int AS booked_stalls
      FROM stalls GROUP BY "exhibitionId"
    ),
    exhibitor_counts AS (
      SELECT "exhibitionId" AS exhibition_id, COUNT(DISTINCT "exhibitorBusinessId")::int AS exhibitors
      FROM exhibition_exhibitors GROUP BY "exhibitionId"
    )
    SELECT e.id, ev.id AS event_id,
      COALESCE(ev.title, e.name) AS name,
      COALESCE(ev.city, e.city) AS city,
      COALESCE(ev.venue, e.venue) AS venue,
      COALESCE(ev."startDate", e."startDate") AS "startDate",
      COALESCE(ev."endDate", e."endDate") AS "endDate",
      CASE COALESCE(ev.status::text, e.status::text)
        WHEN 'DRAFT' THEN 'draft'
        WHEN 'PUBLISHED' THEN 'live'
        WHEN 'PAUSED' THEN 'paused'
        WHEN 'COMPLETED' THEN 'completed'
        ELSE COALESCE(ev.status::text, e.status::text)
      END AS status,
      COALESCE(ev."createdAt", e."createdAt") AS "createdAt",
      o.id AS organizer_id, o.name AS organizer_name,
      COALESCE(ss.total_stalls, 0) AS total_stalls, COALESCE(ss.booked_stalls, 0) AS booked_stalls,
      COALESCE(ec.exhibitors, 0) AS exhibitors_count
    FROM exhibitions e
    LEFT JOIN events ev ON ev.id = e."eventId"
    JOIN organizers o ON o.id = COALESCE(ev."organizerId", e."organizerId")
    LEFT JOIN stall_stats ss ON ss.exhibition_id = e.id
    LEFT JOIN exhibitor_counts ec ON ec.exhibition_id = e.id
    WHERE (${search ?? null}::text IS NULL OR COALESCE(ev.title, e.name) ILIKE '%' || ${search ?? null}::text || '%')
      AND (${organizerId ?? null}::text IS NULL OR o.id = ${organizerId ?? null}::text)
      AND (${city ?? null}::text IS NULL OR COALESCE(ev.city, e.city) ILIKE '%' || ${city ?? null}::text || '%')
      AND (${status ?? null}::text IS NULL OR
        CASE COALESCE(ev.status::text, e.status::text)
          WHEN 'DRAFT' THEN 'draft'
          WHEN 'PUBLISHED' THEN 'live'
          WHEN 'PAUSED' THEN 'paused'
          WHEN 'COMPLETED' THEN 'completed'
          ELSE COALESCE(ev.status::text, e.status::text)
        END = ${status ?? null}::text)
    ORDER BY COALESCE(ev."createdAt", e."createdAt") DESC
  `;

  // Both checkouts, net of refunds (see platformExhibitionSales).
  const sales = await exhibitionSalesTotals(rows.map((r) => r.id));
  const exhibitions = rows.map((r) => ({
    id: r.id,
    eventId: r.event_id,
    name: r.name,
    city: r.city,
    venue: r.venue,
    startDate: r.startDate,
    endDate: r.endDate,
    status: r.status,
    createdAt: r.createdAt,
    organizer: { id: r.organizer_id, name: r.organizer_name },
    totalStalls: r.total_stalls,
    bookedStalls: r.booked_stalls,
    availableStalls: r.total_stalls - r.booked_stalls,
    exhibitorsCount: r.exhibitors_count,
    visitorsCount: exhibitionSalesOf(sales, r.id).visitors,
    ticketsSold: exhibitionSalesOf(sales, r.id).ticketsSold,
    ticketRevenue: exhibitionSalesOf(sales, r.id).ticketRevenue,
    stallRevenue: exhibitionSalesOf(sales, r.id).stallRevenue,
  }));

  res.json({ exhibitions });
});

async function loadPlatformExhibition(id: string) {
  return prisma.exhibition.findUnique({ where: { id }, include: { organizer: { select: { id: true, name: true } } } });
}

router.get("/exhibitions/:id", async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const [stallStats, exhibitorsCount, salesTotals] = await Promise.all([
    prisma.stall.groupBy({ by: ["status"], where: { exhibitionId: exhibition.id }, _count: { _all: true } }),
    prisma.exhibitionExhibitor.count({ where: { exhibitionId: exhibition.id } }),
    exhibitionSalesTotals([exhibition.id]),
  ]);
  const sales = exhibitionSalesOf(salesTotals, exhibition.id);
  const hold = exhibition.eventId
    ? await prisma.event.findUnique({ where: { id: exhibition.eventId }, select: { moderationHeldAt: true, moderationReason: true } })
    : null;
  const totalStalls = stallStats.reduce((s, r) => s + r._count._all, 0);
  const bookedStalls = stallStats.filter((r) => r.status === "reserved" || r.status === "sold").reduce((s, r) => s + r._count._all, 0);

  res.json({
    exhibition: {
      ...exhibition,
      hold: hold?.moderationHeldAt ? { heldAt: hold.moderationHeldAt, reason: hold.moderationReason } : null,
      canHold: !!exhibition.eventId,
      totalStalls,
      bookedStalls,
      availableStalls: totalStalls - bookedStalls,
      exhibitorsCount,
      ticketsSold: sales.ticketsSold,
      // Tickets and stalls, what buyers paid less refunds.
      totalRevenue: Math.round((sales.ticketRevenue + sales.stallRevenue) * 100) / 100,
    },
  });
});

router.get("/exhibitions/:id/stalls", async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const stalls = await prisma.stall.findMany({
    where: { exhibitionId: exhibition.id },
    include: {
      exhibitionExhibitor: { include: { business: { select: { id: true, companyName: true } } } },
      bookings: { orderBy: { createdAt: "desc" }, take: 1, select: { paymentStatus: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  res.json({ stalls });
});

const adminStallActionSchema = z.object({
  action: z.enum(["assign", "release"]).optional(),
  exhibitionExhibitorId: z.string().optional(),
  code: z.string().nullable().optional(),
  stallType: z.enum(["premium", "standard", "basic", "corner", "island"]).nullable().optional(),
  size: z.string().nullable().optional(),
  price: z.number().nonnegative().optional(),
});

// Manual admin override for support/correction purposes — NOT the paid
// booking flow (that's exhibitorParticipations.ts's reserve+pay path, which
// this never touches: it updates the Stall record only, never creates a
// StallBooking/Payment). Guarded updateMany (mirrors that same route's
// TOCTOU-safe pattern) so two concurrent admin assigns can't double-book.
router.patch("/exhibitions/:id/stalls/:stallId", platformAdminMutationRateLimit, async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const parsed = adminStallActionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { action, exhibitionExhibitorId, ...fields } = parsed.data;

  const existing = await prisma.stall.findFirst({ where: { id: req.params.stallId, exhibitionId: exhibition.id } });
  if (!existing) return res.status(404).json({ error: "Stall not found" });

  if (action === "assign") {
    if (!exhibitionExhibitorId) return res.status(400).json({ error: "exhibitionExhibitorId is required to assign a stall" });
    const participation = await prisma.exhibitionExhibitor.findFirst({
      where: { id: exhibitionExhibitorId, exhibitionId: exhibition.id, status: { notIn: ["rejected", "cancelled"] } },
    });
    if (!participation) return res.status(400).json({ error: "That exhibitor participation isn't eligible for a stall assignment" });

    const claimed = await prisma.stall.updateMany({
      where: { id: existing.id, status: "available" },
      data: { status: "reserved", exhibitionExhibitorId: participation.id },
    });
    if (claimed.count === 0) return res.status(409).json({ error: "This stall is no longer available — someone else may have just claimed it" });

    await logAudit({
      actorUserId: req.user!.id,
      action: "platform.stall_assigned",
      entityType: "Stall",
      entityId: existing.id,
      metadata: { exhibitionId: exhibition.id, exhibitionExhibitorId: participation.id },
    });
  } else if (action === "release") {
    await prisma.$transaction(async (tx) => {
      await tx.stall.update({ where: { id: existing.id }, data: { status: "available", exhibitionExhibitorId: null } });
      await endStallSchedules(tx, { stallId: existing.id });
    });
    await logAudit({
      actorUserId: req.user!.id,
      action: "platform.stall_released",
      entityType: "Stall",
      entityId: existing.id,
      metadata: { exhibitionId: exhibition.id, previousExhibitionExhibitorId: existing.exhibitionExhibitorId },
    });
  } else if (Object.keys(fields).length > 0) {
    await prisma.stall.update({ where: { id: existing.id }, data: fields });
    await logAudit({
      actorUserId: req.user!.id,
      action: "platform.stall_updated",
      entityType: "Stall",
      entityId: existing.id,
      metadata: { exhibitionId: exhibition.id, changes: fields },
    });
  }

  const stall = await prisma.stall.findUnique({
    where: { id: existing.id },
    include: { exhibitionExhibitor: { include: { business: { select: { id: true, companyName: true } } } } },
  });
  res.json({ stall });
});

router.get("/exhibitions/:id/tickets", async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const ticketTypes = await prisma.ticketType.findMany({
    where: { exhibitionId: exhibition.id },
    include: { eventTicketType: { select: { id: true } } },
    orderBy: { createdAt: "asc" },
  });
  // Sold and revenue count the linked Event's checkout orders, net of refunds, as the organizer's Tickets list does.
  const mirrorIds = ticketTypes.flatMap((t) => (t.eventTicketType ? [t.eventTicketType.id] : []));
  const [eventSales, checkedInByMirror] = await Promise.all([
    eventTypeSales(mirrorIds, new Date()),
    mirrorIds.length
      ? prisma.eventTicket.groupBy({ by: ["eventTicketTypeId"], where: { eventTicketTypeId: { in: mirrorIds }, status: "USED" }, _count: { _all: true } })
      : Promise.resolve([]),
  ]);

  const tickets = ticketTypes.map((t) => {
    const mirror = t.eventTicketType ? eventSales.get(t.eventTicketType.id) : undefined;
    const sold = mirror?.sold ?? 0;
    const checkedIn = checkedInByMirror.find((row) => row.eventTicketTypeId === t.eventTicketType?.id)?._count._all ?? 0;
    return {
      id: t.id,
      name: t.name,
      price: Number(t.price),
      quantity: t.quantity,
      visible: t.visible,
      sold,
      remaining: Math.max(0, t.quantity - sold),
      checkedIn,
      revenue: Math.round((mirror?.revenue ?? 0) * 100) / 100,
    };
  });
  res.json({ tickets });
});

const adminTicketUpdateSchema = z.object({
  name: z.string().min(1).optional(),
  price: z.number().nonnegative().optional(),
  quantity: z.number().int().nonnegative().optional(),
  visible: z.boolean().optional(),
});

router.patch("/exhibitions/:id/tickets/:ticketTypeId", platformAdminMutationRateLimit, async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const parsed = adminTicketUpdateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const existing = await prisma.ticketType.findFirst({ where: { id: req.params.ticketTypeId, exhibitionId: exhibition.id } });
  if (!existing) return res.status(404).json({ error: "Ticket type not found" });

  if (parsed.data.quantity !== undefined) {
    const soldCount = await exhibitionTicketTypeSold(existing.id);
    if (parsed.data.quantity < soldCount) {
      return res.status(400).json({ error: `Cannot set capacity below ${soldCount} — that many tickets are already sold.` });
    }
  }

  // The Event checkout sells the mirrored type, so the change must reach it too (as the organizer's own edit does).
  const ticket = await prisma.$transaction(async (tx) => {
    if (exhibition.eventId) await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${exhibition.eventId} FOR UPDATE`;
    const updated = await tx.ticketType.update({ where: { id: existing.id }, data: parsed.data });
    if (exhibition.eventId) await syncLegacyTicketTypeToEventTicketType(tx, exhibition.eventId, updated.id);
    return updated;
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.ticket_type_updated",
    entityType: "TicketType",
    entityId: ticket.id,
    metadata: { exhibitionId: exhibition.id, before: { name: existing.name, price: Number(existing.price), quantity: existing.quantity, visible: existing.visible }, after: parsed.data },
  });
  res.json({ ticket });
});

router.get("/exhibitions/:id/exhibitors", async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const participations = await prisma.exhibitionExhibitor.findMany({
    where: { exhibitionId: exhibition.id },
    include: {
      business: { select: { id: true, companyName: true, kycStatus: true } },
      stalls: { select: { id: true, code: true, status: true, price: true } },
      stallBookings: { where: FIRST_STALL_BOOKING, orderBy: { createdAt: "desc" }, take: 1, select: { paymentStatus: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json({ participations });
});

router.get("/exhibitions/:id/visitors", async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  // Every ticket holder: the same list the organizer's Visitors page shows.
  const visitors = await listVisitors(
    { organizerIds: [exhibition.organizerId], scope: { kind: "exhibition", id: exhibition.id }, view: "all" },
    { skip: 0, take: 300 },
  );
  res.json({ visitors });
});

router.get("/exhibitions/:id/payments", async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const payments = await prisma.payment.findMany({
    // Tickets through the exhibition's Event checkout, and stalls.
    where: {
      OR: [
        { stallBooking: { exhibitionId: exhibition.id } },
        ...(exhibition.eventId ? [{ eventTicketOrder: { eventId: exhibition.eventId } }] : []),
      ],
    },
    include: {
      stallBooking: { select: { id: true, exhibitionExhibitor: { select: { business: { select: { companyName: true } } } } } },
      eventTicketOrder: { select: { id: true, user: { select: { fullName: true, email: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  res.json({
    payments: payments.map((payment) => {
      const buyer = payment.eventTicketOrder?.user ?? null;
      return {
        ...payment,
        kind: payment.stallBooking ? ("stall" as const) : ("ticket" as const),
        payer: payment.stallBooking?.exhibitionExhibitor?.business.companyName ?? buyer?.fullName ?? buyer?.email ?? null,
      };
    }),
  });
});

router.get("/exhibitions/:id/analytics", async (req, res) => {
  const exhibition = await loadPlatformExhibition(req.params.id);
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const analytics = await getExhibitionAnalytics(exhibition.id, { includeRevenue: true, includeLeads: true });
  res.json(analytics);
});

// -------- Exhibitors --------

const exhibitorsListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  kycStatus: z.enum(["pending", "verified"]).optional(),
  suspended: z.enum(["true", "false"]).optional(),
  category: z.string().optional(),
  exhibitionId: z.string().optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

interface ExhibitorListRow {
  id: string;
  companyName: string | null;
  businessType: string | null;
  kycStatus: string;
  suspended: boolean;
  createdAt: Date;
  owner_id: string;
  owner_name: string | null;
  owner_email: string;
  owner_phone: string | null;
  participations_count: number;
  stalls_booked: number;
  total_paid: Prisma.Decimal | number | string;
  outstanding_amount: Prisma.Decimal | number | string;
}

router.get("/exhibitors", async (req, res) => {
  const parsed = exhibitorsListQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, kycStatus, suspended, category, exhibitionId, page, pageSize } = parsed.data;

  // The filter is shared by the count and the page, so the total always matches what the filters select.
  const filter = Prisma.sql`
    WHERE (${search ?? null}::text IS NULL OR b."companyName" ILIKE '%' || ${search ?? null}::text || '%' OR u.email ILIKE '%' || ${search ?? null}::text || '%')
      AND (${kycStatus ?? null}::text IS NULL OR b."kycStatus"::text = ${kycStatus ?? null}::text)
      AND (${suspended ?? null}::text IS NULL OR b.suspended = (${suspended ?? null}::text = 'true'))
      AND (${category ?? null}::text IS NULL OR b."businessType" ILIKE '%' || ${category ?? null}::text || '%')
      AND (${exhibitionId ?? null}::text IS NULL OR EXISTS (
        SELECT 1 FROM exhibition_exhibitors ee2 WHERE ee2."exhibitorBusinessId" = b.id AND ee2."exhibitionId" = ${exhibitionId ?? null}::text
      ))`;
  const [{ total: totalRows }] = await prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
    SELECT COUNT(*)::bigint AS total FROM exhibitor_businesses b JOIN users u ON u.id = b."ownerId" ${filter}
  `);
  const total = Number(totalRows);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));

  const rows = await prisma.$queryRaw<ExhibitorListRow[]>`
    WITH
    -- Exhibitions and standalone events (conferences, workshops...) they applied to or take part in.
    participation_counts AS (
      SELECT business_id, COUNT(*)::int AS participations FROM (
        SELECT "exhibitorBusinessId" AS business_id FROM exhibition_exhibitors
        UNION ALL
        SELECT "exhibitorBusinessId" FROM event_exhibitor_participations
      ) p GROUP BY business_id
    ),
    stall_counts AS (
      SELECT ee."exhibitorBusinessId" AS business_id, COUNT(s.id)::int AS stalls_booked
      FROM stalls s JOIN exhibition_exhibitors ee ON ee.id = s."exhibitionExhibitorId"
      GROUP BY ee."exhibitorBusinessId"
    ),
    outstanding AS (
      SELECT ee."exhibitorBusinessId" AS business_id, COALESCE(SUM(s.price), 0) AS outstanding
      FROM stalls s JOIN exhibition_exhibitors ee ON ee.id = s."exhibitionExhibitorId"
      WHERE s.status = 'reserved' GROUP BY ee."exhibitorBusinessId"
    ),
    -- What they paid for stalls, less refunds (a partly refunded payment still counts what was kept).
    paid AS (
      SELECT ee."exhibitorBusinessId" AS business_id, COALESCE(SUM(p.amount - p."refundedAmount"), 0) AS total_paid
      FROM payments p JOIN stall_bookings sb ON sb."paymentId" = p.id JOIN exhibition_exhibitors ee ON ee.id = sb."exhibitionExhibitorId"
      WHERE p.status IN ('paid', 'partially_refunded', 'refunded') GROUP BY ee."exhibitorBusinessId"
    )
    SELECT b.id, b."companyName", b."businessType", b."kycStatus", b.suspended, b."createdAt",
      u.id AS owner_id, u."fullName" AS owner_name, u.email AS owner_email, u.phone AS owner_phone,
      COALESCE(pc.participations, 0) AS participations_count,
      COALESCE(sc.stalls_booked, 0) AS stalls_booked,
      COALESCE(pd.total_paid, 0) AS total_paid,
      COALESCE(o.outstanding, 0) AS outstanding_amount
    FROM exhibitor_businesses b
    JOIN users u ON u.id = b."ownerId"
    LEFT JOIN participation_counts pc ON pc.business_id = b.id
    LEFT JOIN stall_counts sc ON sc.business_id = b.id
    LEFT JOIN paid pd ON pd.business_id = b.id
    LEFT JOIN outstanding o ON o.business_id = b.id
    ${filter}
    ORDER BY b."createdAt" DESC, b.id
    LIMIT ${pageSize} OFFSET ${(currentPage - 1) * pageSize}
  `;

  const exhibitors = rows.map((r) => ({
    id: r.id,
    companyName: r.companyName,
    businessType: r.businessType,
    kycStatus: r.kycStatus,
    suspended: r.suspended,
    createdAt: r.createdAt,
    owner: { id: r.owner_id, fullName: r.owner_name, email: r.owner_email, phone: r.owner_phone },
    participationsCount: r.participations_count,
    stallsBooked: r.stalls_booked,
    totalPaid: Number(r.total_paid),
    outstandingAmount: Number(r.outstanding_amount),
  }));

  res.json({ exhibitors, total, page: currentPage, pageSize });
});

router.get("/exhibitors/:id", async (req, res) => {
  const exhibitor = await prisma.exhibitorBusiness.findUnique({
    where: { id: req.params.id },
    include: { owner: { select: { id: true, fullName: true, email: true, phone: true } }, _count: { select: { participations: true, eventParticipations: true } } },
  });
  if (!exhibitor) return res.status(404).json({ error: "Exhibitor not found" });
  // "participations" counts exhibitions and standalone events, as the Exhibitors list does.
  const { eventParticipations, ...counts } = exhibitor._count;
  res.json({ exhibitor: { ...exhibitor, _count: { ...counts, participations: counts.participations + eventParticipations } } });
});

const exhibitorProfileSchema = z.object({
  companyName: z.string().min(1).optional(),
  businessType: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  gst: z.string().nullable().optional(),
  pan: z.string().nullable().optional(),
  website: httpUrlOrEmpty(500).nullable().optional(),
  // Shown to visitors, so staff can correct or clear it.
  products: productsSchema.nullable().optional(),
  taxCategory: z.string().nullable().optional(),
  invoicePreference: z.string().nullable().optional(),
});

router.patch("/exhibitors/:id", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = exhibitorProfileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "No fields to update" });

  const existing = await prisma.exhibitorBusiness.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Exhibitor not found" });

  const exhibitor = await prisma.exhibitorBusiness.update({ where: { id: existing.id }, data: parsed.data });
  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.exhibitor_updated",
    entityType: "ExhibitorBusiness",
    entityId: exhibitor.id,
    metadata: { before: exhibitorProfileSchema.parse(existing), after: parsed.data },
  });
  res.json({ exhibitor });
});

router.patch("/exhibitors/:id/kyc", platformAdminMutationRateLimit, async (_req, res) => {
  return res.status(409).json({ error: "Manual KYC toggling is disabled. Review submitted KYC documents instead." });
});

router.patch("/exhibitors/:id/suspend", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = suspendSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const existing = await prisma.exhibitorBusiness.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Exhibitor not found" });

  const exhibitor = await prisma.exhibitorBusiness.update({
    where: { id: existing.id },
    data: {
      suspended: parsed.data.suspended,
      suspendedReason: parsed.data.suspended ? (parsed.data.reason ?? null) : null,
      suspendedAt: parsed.data.suspended ? new Date() : null,
    },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: parsed.data.suspended ? "platform.exhibitor_suspended" : "platform.exhibitor_activated",
    entityType: "ExhibitorBusiness",
    entityId: exhibitor.id,
    metadata: { reason: parsed.data.reason },
  });
  res.json({ exhibitor });
});

router.get("/exhibitors/:id/exhibitions", async (req, res) => {
  const exhibitor = await prisma.exhibitorBusiness.findUnique({ where: { id: req.params.id } });
  if (!exhibitor) return res.status(404).json({ error: "Exhibitor not found" });

  const participations = await prisma.exhibitionExhibitor.findMany({
    where: { exhibitorBusinessId: exhibitor.id },
    include: {
      exhibition: { select: { id: true, name: true, city: true, startDate: true, endDate: true, status: true } },
      stalls: { select: { id: true, code: true, status: true, price: true } },
      stallBookings: { orderBy: { createdAt: "desc" }, take: 1, select: { paymentStatus: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json({ participations });
});

router.get("/exhibitors/:id/payments", async (req, res) => {
  const exhibitor = await prisma.exhibitorBusiness.findUnique({ where: { id: req.params.id } });
  if (!exhibitor) return res.status(404).json({ error: "Exhibitor not found" });

  const payments = await prisma.payment.findMany({
    where: { stallBooking: { exhibitionExhibitor: { exhibitorBusinessId: exhibitor.id } } },
    include: { stallBooking: { include: { exhibition: { select: { name: true } } } } },
    orderBy: { createdAt: "desc" },
  });
  res.json({ payments });
});

router.get("/exhibitors/:id/leads", async (req, res) => {
  const exhibitor = await prisma.exhibitorBusiness.findUnique({ where: { id: req.params.id } });
  if (!exhibitor) return res.status(404).json({ error: "Exhibitor not found" });

  const leads = await prisma.eventLead.findMany({
    where: { exhibitorBusinessId: exhibitor.id, archivedAt: null, status: { not: "ARCHIVED" } },
    include: { event: { select: { id: true, title: true, exhibition: { select: { id: true, name: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  // Same row shape as before leads moved to Event leads: lowercase status/priority and the exhibition (or
  // event) name under exhibitionExhibitor.
  res.json({
    leads: leads.map(({ event, ...lead }) => ({
      ...lead,
      status: lead.status.toLowerCase(),
      priority: lead.priority.toLowerCase(),
      source: lead.source.toLowerCase(),
      exhibitionExhibitor: { exhibition: { id: event.exhibition?.id ?? event.id, name: event.exhibition?.name ?? event.title } },
    })),
  });
});

router.get("/exhibitors/:id/audit", async (req, res) => {
  const exhibitor = await prisma.exhibitorBusiness.findUnique({ where: { id: req.params.id } });
  if (!exhibitor) return res.status(404).json({ error: "Exhibitor not found" });

  const memberUserIds = (
    await prisma.exhibitorMembership.findMany({ where: { exhibitorBusinessId: exhibitor.id }, select: { userId: true } })
  )
    .map((m) => m.userId)
    .filter((id): id is string => !!id);

  const logs = await prisma.auditLog.findMany({
    where: {
      OR: [{ entityType: "ExhibitorBusiness", entityId: exhibitor.id }, ...(memberUserIds.length ? [{ actorUserId: { in: memberUserIds } }] : [])],
    },
    include: { actorUser: { select: { email: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json({ logs });
});

// -------- Visitors --------

const visitorsListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  suspended: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});


router.get("/visitors", async (req, res) => {
  const parsed = visitorsListQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, suspended, page, pageSize } = parsed.data;

  // Anyone who bought through the Event checkout. One page at a time, with the total, so every visitor can be
  // reached and searched (the list used to stop at the newest 200).
  const where: Prisma.UserWhereInput = {
    eventTicketOrders: { some: {} },
    ...(search ? { AND: [{ OR: [{ email: { contains: search, mode: "insensitive" } }, { fullName: { contains: search, mode: "insensitive" } }, { phone: { contains: search } }] }] } : {}),
    ...(suspended ? { suspended: suspended === "true" } : {}),
  };
  const total = await prisma.user.count({ where });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const users = await prisma.user.findMany({
    where,
    select: { id: true, fullName: true, email: true, phone: true, suspended: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (currentPage - 1) * pageSize,
    take: pageSize,
  });
  const totals = await visitorTotals(users.map((u) => u.id));

  const visitors = users.map((u) => {
    const t = totals.get(u.id);
    return {
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      suspended: u.suspended,
      createdAt: u.createdAt,
      ticketsCount: t?.tickets ?? 0,
      // "exhibitions" kept as the key for existing clients; it counts every event they bought for.
      exhibitionsCount: t?.events ?? 0,
      lastPurchase: t?.lastPurchase ?? null,
      checkInsCount: t?.checkIns ?? 0,
      totalSpent: t?.spent ?? 0,
    };
  });
  res.json({ visitors, total, page: currentPage, pageSize });
});

router.get("/visitors/:id", async (req, res) => {
  const user = await prisma.user.findFirst({ where: VISITOR_WHERE(req.params.id) });
  if (!user) return res.status(404).json({ error: "Visitor not found" });
  const totals = (await visitorTotals([user.id])).get(user.id);

  res.json({
    visitor: {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      suspended: user.suspended,
      suspendedReason: user.suspendedReason,
      suspendedAt: user.suspendedAt,
      createdAt: user.createdAt,
      ticketsCount: totals?.tickets ?? 0,
      checkInsCount: totals?.checkIns ?? 0,
      totalSpent: totals?.spent ?? 0,
      exhibitionsCount: totals?.events ?? 0,
    },
  });
});

router.patch("/visitors/:id/suspend", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = suspendSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const existing = await prisma.user.findFirst({ where: VISITOR_WHERE(req.params.id) });
  if (!existing) return res.status(404).json({ error: "Visitor not found" });
  if (existing.platformRole && req.user!.platformRole !== "super_admin") {
    return res.status(403).json({ error: "Only a full administrator can suspend a team member's account." });
  }

  const user = await prisma.user.update({
    where: { id: existing.id },
    data: {
      suspended: parsed.data.suspended,
      suspendedReason: parsed.data.suspended ? (parsed.data.reason ?? null) : null,
      suspendedAt: parsed.data.suspended ? new Date() : null,
    },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: parsed.data.suspended ? "platform.visitor_suspended" : "platform.visitor_activated",
    entityType: "User",
    entityId: user.id,
    metadata: { reason: parsed.data.reason },
  });
  res.json({ visitor: { id: user.id, suspended: user.suspended, suspendedReason: user.suspendedReason, suspendedAt: user.suspendedAt } });
});

router.get("/visitors/:id/tickets", async (req, res) => {
  const user = await prisma.user.findFirst({ where: VISITOR_WHERE(req.params.id) });
  if (!user) return res.status(404).json({ error: "Visitor not found" });

  res.json({ purchases: await visitorPurchases(user.id) });
});

router.get("/visitors/:id/payments", async (req, res) => {
  const user = await prisma.user.findFirst({ where: VISITOR_WHERE(req.params.id) });
  if (!user) return res.status(404).json({ error: "Visitor not found" });

  res.json({ payments: await visitorPayments(user.id) });
});

router.get("/visitors/:id/checkins", async (req, res) => {
  const user = await prisma.user.findFirst({ where: VISITOR_WHERE(req.params.id) });
  if (!user) return res.status(404).json({ error: "Visitor not found" });

  res.json({ checkIns: await visitorCheckIns(user.id) });
});

router.get("/visitors/:id/audit", async (req, res) => {
  const user = await prisma.user.findFirst({ where: VISITOR_WHERE(req.params.id) });
  if (!user) return res.status(404).json({ error: "Visitor not found" });

  const logs = await prisma.auditLog.findMany({
    where: { OR: [{ entityType: "User", entityId: user.id }, { actorUserId: user.id }] },
    include: { actorUser: { select: { email: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json({ logs });
});

const paymentStatusSchema = z.enum(["created", "pending", "paid", "failed", "cancelled", "refunded", "partially_refunded"]).optional();

const paymentListQuerySchema = z.object({
  status: paymentStatusSchema,
  search: z.string().trim().max(100).optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(500).optional(),
});

router.get("/payments", async (req, res) => {
  const parsed = paymentListQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid payments filter" });
  const { status, search, from, to, page, pageSize } = parsed.data;

  const createdAt = from || to ? { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } : undefined;
  const where: Prisma.PaymentWhereInput = {
    ...(status ? { status } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(search
      ? {
          OR: [
            { id: { contains: search, mode: "insensitive" } },
            { providerOrderId: { contains: search, mode: "insensitive" } },
            { providerPaymentId: { contains: search, mode: "insensitive" } },
            { stallBooking: { exhibition: { name: { contains: search, mode: "insensitive" } } } },
            // Event checkout orders: by the event's title (an exhibition's Event carries the exhibition's name).
            { eventTicketOrder: { event: { title: { contains: search, mode: "insensitive" } } } },
            { planPurchase: { organizer: { name: { contains: search, mode: "insensitive" } } } },
            { addOnPurchase: { organizer: { name: { contains: search, mode: "insensitive" } } } },
          ],
        }
      : {}),
  };

  // Callers that pass neither page nor pageSize (dashboard health, reports) keep the original
  // "latest 200" behaviour; the Payments screen paginates explicitly.
  const size = pageSize ?? (page ? 25 : 200);
  const currentPage = page ?? 1;
  const [payments, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: {
        stallBooking: { select: { id: true, exhibition: { select: { name: true } } } },
        eventTicketOrder: { select: { id: true, event: { select: { title: true, exhibition: { select: { name: true } } } } } },
        planPurchase: { select: { id: true, plan: { select: { name: true } }, organizer: { select: { name: true } } } },
        addOnPurchase: { select: { id: true, kind: true, quantityAdded: true, organizer: { select: { name: true } } } },
        homepageBanner: { select: { id: true, event: { select: { title: true } } } },
        featuredListing: { select: { id: true, event: { select: { title: true } }, exhibitorBusiness: { select: { companyName: true } } } },
      },
      orderBy: { createdAt: "desc" },
      skip: (currentPage - 1) * size,
      take: size,
    }),
    prisma.payment.count({ where }),
  ]);
  res.json({ payments: payments.map((payment) => ({ ...payment, ...describePayment(payment) })), total, page: currentPage, pageSize: size });
});

/**
 * What a payment was for, in words, whichever flow took it: visitor tickets (Event checkout), a stall, an
 * organizer's plan, or a homepage banner.
 */
function describePayment(payment: {
  stallBooking: { exhibition: { name: string } } | null;
  eventTicketOrder: { event: { title: string; exhibition: { name: string } | null } } | null;
  planPurchase: { plan: { name: string }; organizer: { name: string } } | null;
  addOnPurchase?: { kind: string; quantityAdded: number; organizer: { name: string } } | null;
  homepageBanner: { event: { title: string } } | null;
  featuredListing?: { event: { title: string } | null; exhibitorBusiness?: { companyName: string | null } | null } | null;
}): { kind: "ticket" | "stall" | "plan" | "banner" | null; forName: string | null } {
  if (payment.eventTicketOrder) return { kind: "ticket", forName: payment.eventTicketOrder.event.exhibition?.name ?? payment.eventTicketOrder.event.title };
  if (payment.stallBooking) return { kind: "stall", forName: payment.stallBooking.exhibition.name };
  if (payment.planPurchase) return { kind: "plan", forName: `${payment.planPurchase.plan.name} plan · ${payment.planPurchase.organizer.name}` };
  if (payment.addOnPurchase) {
    const what: Record<string, string> = { ATTENDEES: "attendees", STALLS: "stalls", SEAT: "team seat", ANNUAL_EVENT: "Growth Annual event" };
    return { kind: "plan", forName: `Add-on: +${payment.addOnPurchase.quantityAdded} ${what[payment.addOnPurchase.kind] ?? "add-on"} · ${payment.addOnPurchase.organizer.name}` };
  }
  if (payment.homepageBanner) return { kind: "banner", forName: `Homepage banner · ${payment.homepageBanner.event.title}` };
  if (payment.featuredListing) return { kind: "banner", forName: `Featured listing · ${payment.featuredListing.event?.title ?? payment.featuredListing.exhibitorBusiness?.companyName ?? "exhibitor"}` };
  return { kind: null, forName: null };
}

// -------- Audit logs --------

const auditQuerySchema = z.object({
  // Part of a name is enough ("platform." finds every platform action, "organizer" every Organizer record).
  action: z.string().trim().max(120).optional(),
  entityType: z.string().trim().max(120).optional(),
  actorUserId: z.string().optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

router.get("/audit-logs", async (req, res) => {
  const parsed = auditQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { action, entityType, actorUserId, from, to, page, pageSize } = parsed.data;
  if (from && to && new Date(from) > new Date(to)) return res.status(400).json({ error: "The start date must be before the end date" });

  // One page at a time with the total, so older events can be reached (the list used to stop at the newest 300).
  const where: Prisma.AuditLogWhereInput = {
    ...(action ? { action: { contains: action, mode: "insensitive" } } : {}),
    ...(entityType ? { entityType: { contains: entityType, mode: "insensitive" } } : {}),
    ...(actorUserId ? { actorUserId } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: dateRangeEnd(to) } : {}) } } : {}),
  };
  const total = await prisma.auditLog.count({ where });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const logs = await prisma.auditLog.findMany({
    where,
    include: { actorUser: { select: { id: true, email: true, fullName: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (currentPage - 1) * pageSize,
    take: pageSize,
  });
  res.json({ logs, total, page: currentPage, pageSize });
});

// -------- Support tickets --------
//
// Admin-facing only: there is no organizer/exhibitor self-service "raise a
// ticket" UI in this codebase, so every ticket is logged by a platform
// admin on the requester's behalf. Real, persisted data — SupportTicket /
// SupportTicketMessage are new Prisma models (see schema.prisma), not a
// stub. Internal notes (isInternalNote) are never appropriate to show a
// requester; since there is no requester-facing view yet this doesn't
// currently filter anything, but every response here is written as if a
// less-trusted caller could one day read it.

const SUPPORT_STATUSES = ["open", "in_progress", "waiting_customer", "resolved", "closed"] as const;
const SUPPORT_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
const SUPPORT_CATEGORIES = ["account", "exhibition", "exhibitor", "visitor", "payment", "subscription", "technical", "other"] as const;

function lastActivityAt(ticket: { updatedAt: Date; messages: { createdAt: Date }[] }): Date {
  const latestMessage = ticket.messages.length > 0 ? ticket.messages[ticket.messages.length - 1].createdAt : null;
  return latestMessage && latestMessage > ticket.updatedAt ? latestMessage : ticket.updatedAt;
}

const supportListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(SUPPORT_STATUSES).optional(),
  priority: z.enum(SUPPORT_PRIORITIES).optional(),
  category: z.enum(SUPPORT_CATEGORIES).optional(),
  kind: z.enum(["support", "demo_request", "event_report", "expo_claim"]).optional(),
  assignedToUserId: z.string().uuid().optional(),
  unassigned: z.enum(["true"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

router.get("/support", async (req, res) => {
  const parsed = supportListQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, status, priority, category, kind, assignedToUserId, unassigned, page, limit } = parsed.data;

  const where = {
    ...(status ? { status } : {}),
    ...(priority ? { priority } : {}),
    ...(category ? { category } : {}),
    ...(kind ? { kind } : {}),
    ...(unassigned ? { assignedToUserId: null } : assignedToUserId ? { assignedToUserId } : {}),
    ...(search
      ? {
          OR: [
            { subject: { contains: search, mode: "insensitive" as const } },
            { requesterName: { contains: search, mode: "insensitive" as const } },
            { companyName: { contains: search, mode: "insensitive" as const } },
            { requesterEmail: { contains: search, mode: "insensitive" as const } },
            { organizer: { name: { contains: search, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [tickets, total, statusCounts, priorityCounts, unassignedCount, demoRequestCount] = await Promise.all([
    prisma.supportTicket.findMany({
      where,
      include: {
        organizer: { select: { id: true, name: true } },
        assignedToUser: { select: { id: true, email: true, fullName: true } },
        messages: { orderBy: { createdAt: "asc" }, select: { createdAt: true } },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.supportTicket.count({ where }),
    prisma.supportTicket.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.supportTicket.groupBy({ by: ["priority"], _count: { _all: true } }),
    prisma.supportTicket.count({ where: { assignedToUserId: null } }),
    prisma.supportTicket.count({ where: { kind: "demo_request" } }),
  ]);

  res.json({
    tickets: tickets.map((t) => ({
      id: t.id,
      kind: t.kind,
      subject: t.subject,
      category: t.category,
      priority: t.priority,
      status: t.status,
      requesterName: t.requesterName,
      requesterEmail: t.requesterEmail,
      companyName: t.companyName,
      organizer: t.organizer,
      assignedToUser: t.assignedToUser,
      createdAt: t.createdAt,
      lastActivityAt: lastActivityAt(t),
      messageCount: t.messages.length,
    })),
    pageInfo: { page, limit, total, totalPages: Math.ceil(total / limit) },
    summary: {
      open: statusCounts.find((row) => row.status === "open")?._count._all ?? 0,
      inProgress: statusCounts.find((row) => row.status === "in_progress")?._count._all ?? 0,
      waiting: statusCounts.find((row) => row.status === "waiting_customer")?._count._all ?? 0,
      resolved: statusCounts.find((row) => row.status === "resolved")?._count._all ?? 0,
      unassigned: unassignedCount,
      highPriority: (priorityCounts.find((row) => row.priority === "high")?._count._all ?? 0) +
        (priorityCounts.find((row) => row.priority === "urgent")?._count._all ?? 0),
      demoRequests: demoRequestCount,
      total,
    },
  });
});
router.get("/support/:id", async (req, res) => {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: req.params.id },
    include: {
      organizer: { select: { id: true, name: true } },
      requesterUser: { select: { id: true, email: true, fullName: true } },
      assignedToUser: { select: { id: true, email: true, fullName: true } },
      messages: {
        orderBy: { createdAt: "asc" },
        include: { authorUser: { select: { id: true, email: true, fullName: true } } },
      },
    },
  });
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });
  res.json({ ticket });
});

const createTicketSchema = z.object({
  subject: z.string().min(1),
  description: z.string().min(1),
  category: z.enum(SUPPORT_CATEGORIES).default("other"),
  priority: z.enum(SUPPORT_PRIORITIES).default("medium"),
  requesterName: z.string().optional(),
  requesterEmail: z.string().email().optional(),
  requesterUserId: z.string().optional(),
  organizerId: z.string().optional(),
});

router.post("/support", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = createTicketSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const ticket = await prisma.$transaction(async (tx) => {
    const created = await tx.supportTicket.create({
      data: {
        subject: parsed.data.subject,
        category: parsed.data.category,
        priority: parsed.data.priority,
        requesterName: parsed.data.requesterName,
        requesterEmail: parsed.data.requesterEmail,
        requesterUserId: parsed.data.requesterUserId,
        organizerId: parsed.data.organizerId,
        messages: { create: { authorUserId: req.user!.id, body: parsed.data.description, isInternalNote: false } },
      },
      include: { organizer: { select: { id: true, name: true } }, assignedToUser: true, messages: true },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: req.user!.id,
        action: "support.ticket_created",
        entityType: "SupportTicket",
        entityId: created.id,
        metadata: { subject: created.subject, category: created.category, priority: created.priority },
      },
    });
    return created;
  });

  res.status(201).json({ ticket });
});

const updateTicketSchema = z.object({
  status: z.enum(SUPPORT_STATUSES).optional(),
  priority: z.enum(SUPPORT_PRIORITIES).optional(),
  assignedToUserId: z.string().uuid().nullable().optional(),
}).strict();

router.patch("/support/:id", platformAdminMutationRateLimit, async (req, res) => {
  const existing = await prisma.supportTicket.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Ticket not found" });

  const parsed = updateTicketSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "No changes provided" });

  if (parsed.data.assignedToUserId) {
    const eligibleAssignee = await prisma.user.findFirst({
      where: { id: parsed.data.assignedToUserId, platformRole: "super_admin", suspended: false },
      select: { id: true },
    });
    if (!eligibleAssignee) {
      return res.status(400).json({ error: "Assignee must be an active platform administrator" });
    }
  }

  const becomingResolved = parsed.data.status && ["resolved", "closed"].includes(parsed.data.status) && !["resolved", "closed"].includes(existing.status);
  const becomingReopened = parsed.data.status && !["resolved", "closed"].includes(parsed.data.status) && ["resolved", "closed"].includes(existing.status);
  const ticket = await prisma.$transaction(async (tx) => {
    const updated = await tx.supportTicket.update({
      where: { id: existing.id },
      data: {
        ...parsed.data,
        ...(becomingResolved ? { resolvedAt: new Date() } : {}),
        ...(becomingReopened ? { resolvedAt: null } : {}),
      },
      include: {
        organizer: { select: { id: true, name: true } },
        assignedToUser: { select: { id: true, email: true, fullName: true } },
      },
    });

    if (parsed.data.status && parsed.data.status !== existing.status) {
      const audit = await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: "support.ticket_status_changed",
          entityType: "SupportTicket",
          entityId: updated.id,
          metadata: { previousStatus: existing.status, newStatus: updated.status },
        },
      });
      if (updated.requesterUserId) {
        await enqueueNotificationIntent({
          eventKey: "support.ticket.status_changed",
          idempotencyKey: `support-ticket:${updated.id}:status:${audit.id}`,
          eventType: "SUPPORT_STATUS_CHANGED",
          entityType: "SupportTicket",
          entityId: updated.id,
          payload: { actorUserId: req.user!.id, status: updated.status, ownerType: updated.organizerId ? "organizer" : updated.exhibitorBusinessId ? "exhibitor" : "platform" },
          actorUserId: req.user!.id,
        }, tx);
      }
    }
    if (parsed.data.priority && parsed.data.priority !== existing.priority) {
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: "support.ticket_priority_changed",
          entityType: "SupportTicket",
          entityId: updated.id,
          metadata: { previousPriority: existing.priority, newPriority: updated.priority },
        },
      });
    }
    if (parsed.data.assignedToUserId !== undefined && parsed.data.assignedToUserId !== existing.assignedToUserId) {
      const audit = await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: parsed.data.assignedToUserId ? "support.ticket_assigned" : "support.ticket_unassigned",
          entityType: "SupportTicket",
          entityId: updated.id,
          metadata: { previousAssigneeUserId: existing.assignedToUserId, assignedToUserId: updated.assignedToUserId },
        },
      });
      if (updated.assignedToUserId && updated.assignedToUserId !== req.user!.id) {
        await enqueueNotificationIntent({
          eventKey: "support.ticket.assigned",
          idempotencyKey: `support-ticket:${updated.id}:assignment:${audit.id}`,
          eventType: "SUPPORT_ASSIGNED",
          entityType: "SupportTicket",
          entityId: updated.id,
          payload: { actorUserId: req.user!.id, assignedToUserId: updated.assignedToUserId },
          actorUserId: req.user!.id,
        }, tx);
      }
    }
    return updated;
  });

  res.json({ ticket });
});
const addMessageSchema = z.object({ body: z.string().min(1), isInternalNote: z.boolean().default(false) });

router.post("/support/:id/messages", platformAdminMutationRateLimit, async (req, res) => {
  const ticket = await prisma.supportTicket.findUnique({ where: { id: req.params.id } });
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });

  const parsed = addMessageSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.supportTicketMessage.create({
      data: {
        ticketId: ticket.id,
        authorUserId: req.user!.id,
        body: parsed.data.body,
        isInternalNote: parsed.data.isInternalNote,
      },
      include: { authorUser: { select: { id: true, email: true, fullName: true } } },
    });
    await tx.supportTicket.update({ where: { id: ticket.id }, data: { updatedAt: new Date() } });
    await tx.auditLog.create({
      data: {
        actorUserId: req.user!.id,
        action: parsed.data.isInternalNote ? "support.ticket_internal_note_added" : "support.ticket_staff_reply_added",
        entityType: "SupportTicket",
        entityId: ticket.id,
        metadata: { messageId: created.id, isInternalNote: parsed.data.isInternalNote },
      },
    });
    if (parsed.data.isInternalNote || ticket.requesterUserId) {
      await enqueueNotificationIntent({
        eventKey: parsed.data.isInternalNote ? "support.ticket.internal_note_added" : "support.ticket.staff_replied",
        idempotencyKey: `support-ticket:${ticket.id}:message:${created.id}`,
        eventType: parsed.data.isInternalNote ? "SUPPORT_INTERNAL_NOTE_ADDED" : "SUPPORT_STAFF_REPLIED",
        entityType: "SupportTicket",
        entityId: ticket.id,
        payload: { actorUserId: req.user!.id, messageId: created.id, ownerType: ticket.organizerId ? "organizer" : ticket.exhibitorBusinessId ? "exhibitor" : "platform" },
        actorUserId: req.user!.id,
      }, tx);
    }
    return created;
  });

  res.status(201).json({ message });
});

// -------- Payment reconciliation --------

const paymentReconciliationQuerySchema = z.object({
  from: dateString.optional(),
  to: dateString.optional(),
  limit: z.coerce.number().int().min(1).max(10000).default(5000),
});

router.post("/payment-reconciliation/recover-provider-orders", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = paymentReconciliationQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from ? new Date(parsed.data.from) : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    return res.status(400).json({ error: "Invalid recovery date window" });
  }

  const result = await recoverProviderOrders({ from, to, limit: parsed.data.limit });
  res.json(result);
});

router.post("/payment-reconciliation/reconcile-provider-refunds", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = paymentReconciliationQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from ? new Date(parsed.data.from) : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    return res.status(400).json({ error: "Invalid refund reconciliation date window" });
  }

  const result = await reconcileProviderRefunds({ from, to, limit: parsed.data.limit });
  res.json(result);
});

router.get("/payment-reconciliation", async (req, res) => {
  const parsed = paymentReconciliationQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from ? new Date(parsed.data.from) : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    return res.status(400).json({ error: "Invalid reconciliation date window" });
  }

  const report = await reconcilePayments({ from, to, limit: parsed.data.limit });
  res.json(report);
});

// -------- Platform settings --------
//
// A single persisted row (PlatformSettings, id="singleton"). Registration and
// Exhibition creation flags are enforced by platformPolicy in their routes;
// maintenanceMode is enforced by platformMaintenanceMode middleware. The
// remaining fields configure platform-wide display/default preferences. Provider
// credentials, 2FA, and integrations are omitted until their flows are wired up.

async function loadOrCreateSettings() {
  return prisma.platformSettings.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });
}

router.get("/settings", async (_req, res) => {
  const [settings, spentPaise] = await Promise.all([loadOrCreateSettings(), aiSpentPaise()]);
  res.json({ settings, ai: { keyReady: aiKeyReady(), spentThisMonthInr: Math.ceil(spentPaise / 100) } });
});

const updateSettingsSchema = z.object({
  platformName: z.string().min(1).optional(),
  supportEmail: z.string().email().nullable().optional(),
  // Public contact details shown in the footer, Contact page, Help Center and dashboard.
  // Empty/null unpublishes the value; nothing is shown until a Super Admin sets it.
  supportPhone: z.string().trim().max(32).regex(/^\+?[0-9()\-\s]{6,32}$/, "Enter a valid phone number").nullable().optional(),
  supportHours: z.string().trim().max(120).nullable().optional(),
  // Office address and Grievance Officer for the Contact / Privacy / Terms pages. Null = hidden.
  supportAddress: z.string().trim().max(300).nullable().optional(),
  grievanceOfficerName: z.string().trim().max(120).nullable().optional(),
  grievanceOfficerEmail: z.string().trim().max(254).email().nullable().optional(),
  // Enforced by platformPolicy in the signup route.
  allowOrganizerRegistration: z.boolean().optional(),
  allowExhibitionCreation: z.boolean().optional(),
  // Enforced by platformMaintenanceMode middleware.
  maintenanceMode: z.boolean().optional(),
  maintenanceMessage: z.string().nullable().optional(),
  // A new organizer's first event needs a super admin's approval before it can go live (lib/eventReview).
  requireEventReview: z.boolean().optional(),
  // What AI help may cost in a month, in rupees. Empty or 0 switches it off (lib/ai/gateway).
  // Whether organizers may offer stalls in parts (lib/stallPaymentPlans). Plans already agreed carry on.
  stallPaymentPlansEnabled: z.boolean().optional(),
  expoPassEnabled: z.boolean().optional(),
  aiMonthlyLimitInr: z.number().int().min(0).max(1_000_000).nullable().optional(),
});

router.patch("/settings", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "No changes provided" });

  const existing = await loadOrCreateSettings();
  const settings = await prisma.platformSettings.update({
    where: { id: "singleton" },
    data: { ...parsed.data, updatedByUserId: req.user!.id },
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: "platform.settings_updated",
    entityType: "PlatformSettings",
    entityId: "singleton",
    metadata: { changed: Object.keys(parsed.data), previous: existing, next: settings },
  });

  res.json({ settings });
});

export default router;
