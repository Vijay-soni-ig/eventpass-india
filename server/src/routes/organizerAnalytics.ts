import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { organizerIdsWithPermission } from "../lib/access";
import { getOrganizerDashboard, getExhibitionAnalytics } from "../lib/analyticsService";
import { prisma } from "../lib/prisma";
import { getPayoutSettings } from "../lib/organizerLedger";
import { getOrganizerTrends } from "../lib/organizerTrends";
import { dateRangeEnd, dateString } from "../lib/validation";

const router = Router();

router.use(requireAuth, requireOrganizerAccess);

const rangeSchema = z.object({
  exhibitionId: z.string().optional(),
  from: dateString.optional(),
  to: dateString.optional(),
});

router.get("/dashboard", async (req, res) => {
  const parsed = rangeSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  // Every organizer role can see the operational counts (exhibitions,
  // stalls, visitors, check-ins); revenue and lead figures are only
  // included if the caller's role actually grants that visibility —
  // finance sees money without leads, marketing sees leads without money,
  // owner/admin see both. Never a blanket dashboard everyone gets in full.
  const [viewIds, revenueIds, leadIds] = await Promise.all([
    organizerIdsWithPermission(req.user!, "exhibition:view"),
    organizerIdsWithPermission(req.user!, "payment:view"),
    organizerIdsWithPermission(req.user!, "lead:analytics"),
  ]);
  if (viewIds.length === 0) {
    return res.status(403).json({ error: "You do not have permission to view analytics" });
  }

  const metrics = await getOrganizerDashboard(viewIds, {
    exhibitionId: parsed.data.exhibitionId,
    from: parsed.data.from ? new Date(parsed.data.from) : undefined,
    to: dateRangeEnd(parsed.data.to),
    revenueOrganizerIds: revenueIds.filter((id) => viewIds.includes(id)),
    leadOrganizerIds: leadIds.filter((id) => viewIds.includes(id)),
  });

  res.json(metrics);
});

/** Daily tickets and money for the dashboard charts. Revenue only for organizers where the caller may see payments. */
router.get("/trends", async (req, res) => {
  const parsed = z.object({ from: dateString.optional(), to: dateString.optional() }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const [viewIds, revenueIds] = await Promise.all([
    organizerIdsWithPermission(req.user!, "event:view"),
    organizerIdsWithPermission(req.user!, "payment:view"),
  ]);
  if (viewIds.length === 0) return res.status(403).json({ error: "You do not have permission to view analytics" });
  const to = dateRangeEnd(parsed.data.to) ?? new Date();
  const from = parsed.data.from ? new Date(parsed.data.from) : new Date(to.getTime() - 29 * 24 * 60 * 60 * 1000);
  if (!(from <= to) || to.getTime() - from.getTime() > 120 * 24 * 60 * 60 * 1000) return res.status(400).json({ error: "Choose a period of up to 120 days" });
  res.json(await getOrganizerTrends({ organizerIds: viewIds, revenueOrganizerIds: revenueIds.filter((id) => viewIds.includes(id)), from, to }));
});

router.get("/exhibitions/:id", async (req, res) => {
  const parsed = rangeSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const viewIds = await organizerIdsWithPermission(req.user!, "exhibition:view");
  const exhibition = viewIds.length
    ? await prisma.exhibition.findFirst({ where: { id: req.params.id, organizerId: { in: viewIds } } })
    : null;
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  const [revenueIds, leadIds] = await Promise.all([
    organizerIdsWithPermission(req.user!, "payment:view"),
    organizerIdsWithPermission(req.user!, "lead:analytics"),
  ]);

  const analytics = await getExhibitionAnalytics(exhibition.id, {
    from: parsed.data.from ? new Date(parsed.data.from) : undefined,
    to: dateRangeEnd(parsed.data.to),
    includeRevenue: revenueIds.includes(exhibition.organizerId),
    includeLeads: leadIds.includes(exhibition.organizerId),
  });

  res.json(analytics);
});

type AttentionItem = {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  context: string;
  actionLabel: string;
  actionHref: string;
};

const DRAFT_START_WINDOW_DAYS = 14;

// What an organizer should act on first. Each item is computed only for the
// organizers where the caller holds the permission that item needs, so a role
// without payment access never learns about refunds or payment setup.
router.get("/attention", async (req, res) => {
  const [applicationIds, eventIds, paymentIds, accountIds] = await Promise.all([
    organizerIdsWithPermission(req.user!, "exhibitionExhibitor:view"),
    organizerIdsWithPermission(req.user!, "event:view"),
    organizerIdsWithPermission(req.user!, "payment:view"),
    organizerIdsWithPermission(req.user!, "paymentAccount:manage"),
  ]);

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const windowEnd = new Date(today.getTime() + DRAFT_START_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  // Organizers ExhibitTix collects for can sell without an account of their own.
  const { managedPaymentsEnabled } = await getPayoutSettings();

  const [failedRefunds, refundRequests, pendingApplications, soonDrafts, publishedWithoutAccount] = await Promise.all([
    paymentIds.length
      ? prisma.refund.count({
          where: {
            status: "FAILED",
            // A retry that went through (or is still going) settles the failure, so it is no longer the organizer's to fix.
            NOT: { payment: { refunds: { some: { status: { in: ["SUCCEEDED", "PROCESSING", "REQUESTED"] } } } } },
            payment: {
              OR: [
                { eventTicketOrder: { event: { organizerId: { in: paymentIds } } } },
                { stallBooking: { exhibition: { organizerId: { in: paymentIds } } } },
              ],
            },
          },
        })
      : 0,
    paymentIds.length ? prisma.refundRequest.count({ where: { status: "PENDING", organizerId: { in: paymentIds } } }) : 0,
    applicationIds.length
      ? prisma.exhibitionExhibitor.count({ where: { status: "applied", exhibition: { organizerId: { in: applicationIds } } } })
      : 0,
    eventIds.length
      ? prisma.event.findMany({
          where: { organizerId: { in: eventIds }, status: "DRAFT", archivedAt: null, startDate: { gte: today, lte: windowEnd } },
          select: { id: true, title: true, startDate: true },
          orderBy: { startDate: "asc" },
          take: 3,
        })
      : [],
    accountIds.length
      ? prisma.organizer.count({
          where: {
            id: { in: accountIds },
            events: { some: { status: "PUBLISHED", archivedAt: null } },
            OR: [{ paymentAccount: null }, { paymentAccount: { status: "disconnected" } }],
            // Buyers can already pay this organizer straight to their own UPI.
            NOT: { directPaymentSettings: { enabled: true } },
            ...(managedPaymentsEnabled ? { paymentCollectionMode: "OWN_GATEWAY" as const } : {}),
          },
        })
      : 0,
  ]);

  const items: AttentionItem[] = [];
  if (failedRefunds > 0) {
    items.push({
      id: "failed-refunds",
      severity: "critical",
      title: `${failedRefunds} refund${failedRefunds === 1 ? "" : "s"} failed`,
      context: "The gateway rejected these refunds. Retry them or settle with the buyer directly.",
      actionLabel: "Review payments",
      actionHref: "/organizer/payments",
    });
  }
  if (refundRequests > 0) {
    items.push({
      id: "refund-requests",
      severity: "warning",
      title: `${refundRequests} refund request${refundRequests === 1 ? "" : "s"} waiting for your answer`,
      context: "Someone can't come and asks for their money back. They are told whether you approve or decline.",
      actionLabel: "Answer",
      actionHref: "/organizer/payments",
    });
  }
  if (publishedWithoutAccount > 0) {
    items.push({
      id: "payment-account",
      severity: "warning",
      title: "Choose how you get paid",
      context: "You have published events but no way to take online payments, so paid tickets and stalls can't be collected.",
      actionLabel: "Open settings",
      actionHref: "/organizer/settings?tab=payments",
    });
  }
  if (pendingApplications > 0) {
    items.push({
      id: "pending-applications",
      severity: "warning",
      title: `${pendingApplications} exhibitor application${pendingApplications === 1 ? "" : "s"} waiting for review`,
      context: "Exhibitors can't pick a stall until you approve them.",
      actionLabel: "Review",
      actionHref: "/organizer/exhibitors",
    });
  }
  for (const event of soonDrafts) {
    items.push({
      id: `draft-${event.id}`,
      severity: "info",
      title: `"${event.title}" is still a draft`,
      context: `It starts on ${event.startDate!.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}. Publish it so visitors can find it.`,
      actionLabel: "Open event",
      actionHref: `/organizer/events/${event.id}`,
    });
  }

  res.json({ items });
});

export default router;
