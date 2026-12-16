import { isMultiDayEvent } from "../lib/eventDays";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { organizerIdsWithPermission } from "../lib/access";
import { prisma } from "../lib/prisma";
import { eventTypeSales } from "../lib/organizerTicketTypes";
import { eventAnalyticsLegacy } from "../lib/eventAnalyticsLegacy";

const TREND_DAYS = 30;

/** The last 30 days, oldest first, in the event's own timezone (YYYY-MM-DD). */
function lastDays(timezone: string, now = new Date()): string[] {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  return Array.from({ length: TREND_DAYS }, (_, i) => format.format(new Date(now.getTime() - (TREND_DAYS - 1 - i) * 86_400_000)));
}

function safeTimezone(timezone: string | null | undefined): string {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone ?? "Asia/Kolkata" });
    return timezone ?? "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}

const router = Router();
router.use(requireAuth, requireOrganizerAccess);

/**
 * Tickets that were valid but never used, counted only once the event is over (the day after its end date,
 * like every other "is it over" check). Before that an unused ticket is just someone who hasn't arrived yet.
 */
export function ticketNoShows(activeTickets: number, endDate: Date | null, now = Date.now()): number | null {
  if (!endDate || endDate.getTime() + 86_400_000 >= now) return null;
  return activeTickets;
}

router.get("/:id", async (req, res) => {
  const eventId = z.string().uuid().safeParse(req.params.id);
  if (!eventId.success) return res.status(400).json({ error: "Invalid event id" });

  const organizerIds = await organizerIdsWithPermission(req.user!, "event:view");
  const event = organizerIds.length
    ? await prisma.event.findFirst({
        where: { id: eventId.data, organizerId: { in: organizerIds }, archivedAt: null },
        select: { id: true, organizerId: true, title: true, status: true, startDate: true, endDate: true, timezone: true, exhibition: { select: { id: true } }, moduleEnablements: { where: { moduleType: "ANALYTICS", enabled: true }, select: { id: true } } },
      })
    : null;
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.moduleEnablements.length === 0) return res.status(409).json({ error: "Analytics module is not enabled for this event" });

  // Event visibility is not financial visibility. Only members with payment:view
  // may receive monetary analytics for this organizer's event.
  const paymentViewOrganizerIds = await organizerIdsWithPermission(req.user!, "payment:view");
  const canSeeFinancials = paymentViewOrganizerIds.includes(event.organizerId);

  const [registrationCounts, ticketCounts, checkInCount, ticketTypes] = await Promise.all([
    prisma.eventRegistration.groupBy({
      by: ["status"],
      where: { eventId: event.id },
      _count: { _all: true },
    }),
    prisma.eventTicket.groupBy({
      by: ["status"],
      where: { eventId: event.id },
      _count: { _all: true },
    }),
    prisma.eventTicketCheckIn.count({ where: { eventId: event.id } }),
    prisma.eventTicketType.findMany({
      where: { eventId: event.id },
      orderBy: { sortOrder: "asc" },
      select: { id: true, name: true, capacity: true, price: true, status: true },
    }),
  ]);

  const registrations = { total: 0, confirmed: 0, pending: 0, cancelled: 0 };
  for (const row of registrationCounts) {
    const count = row._count._all;
    registrations.total += count;
    if (row.status === "CONFIRMED") registrations.confirmed += count;
    if (row.status === "PENDING") registrations.pending += count;
    if (row.status === "CANCELLED") registrations.cancelled += count;
  }

  const tickets = { total: 0, active: 0, used: 0, cancelled: 0, refunded: 0 };
  for (const row of ticketCounts) {
    const count = row._count._all;
    tickets.total += count;
    if (row.status === "ACTIVE") tickets.active += count;
    if (row.status === "USED") tickets.used += count;
    if (row.status === "CANCELLED") tickets.cancelled += count;
    if (row.status === "REFUNDED") tickets.refunded += count;
  }

  const paidOrders = await prisma.eventTicketOrder.count({ where: { eventId: event.id, status: "PAID" } });
  const refundedOrders = await prisma.eventTicketOrder.count({ where: { eventId: event.id, status: "REFUNDED" } });
  const [paidRevenue, refundedRevenue] = canSeeFinancials
    ? await Promise.all([
        prisma.eventTicketOrder.aggregate({
          // Gross paid sales include orders that were subsequently fully refunded.
          // Refunds are subtracted separately below when calculating net ticket revenue.
          where: { eventId: event.id, status: { in: ["PAID", "REFUNDED"] } },
          _sum: { totalAmount: true },
        }),
        // Sum persisted payment-level refunds, including partial refunds where the
        // order remains PAID. Order status alone is not a complete refund ledger.
        prisma.payment.aggregate({
          where: { eventTicketOrder: { is: { eventId: event.id } } },
          _sum: { refundedAmount: true },
        }),
      ])
    : [null, null];

  // Paid orders by the link the buyer came from. Untagged orders are "direct".
  const sourceRows = await prisma.eventTicketOrder.groupBy({
    by: ["source"],
    where: { eventId: event.id, status: "PAID" },
    _count: { _all: true },
    _sum: { quantity: true, totalAmount: true },
  });
  const timezone = safeTimezone(event.timezone);
  // An exhibition's older bookings (sold before the Event checkout) count too, as the check-in screen counts them.
  const legacy = await eventAnalyticsLegacy(event.exhibition?.id, timezone, new Date(Date.now() - (TREND_DAYS + 1) * 86_400_000), canSeeFinancials);
  if (isMultiDayEvent(event.startDate, event.endDate)) {
    // Several days: a ticket used on an earlier day is still ACTIVE for the rest, but that person did attend.
    const attended = await prisma.eventTicket.count({ where: { eventId: event.id, status: "ACTIVE", checkedInAt: { not: null } } });
    tickets.active -= attended;
    tickets.used += attended;
  }
  tickets.total += legacy.tickets.total;
  tickets.active += legacy.tickets.active;
  tickets.used += legacy.tickets.used;
  tickets.refunded += legacy.tickets.refunded;
  const salesBySource = sourceRows
    .map((row) => ({
      source: row.source,
      orders: row._count._all,
      tickets: row._sum.quantity ?? 0,
      revenue: canSeeFinancials ? Number(row._sum.totalAmount ?? 0) : null,
    }));
  if (legacy.direct.orders > 0) {
    const direct = salesBySource.find((row) => !row.source);
    if (direct) {
      direct.orders += legacy.direct.orders;
      direct.tickets += legacy.direct.tickets;
      if (direct.revenue !== null) direct.revenue += legacy.direct.revenue;
    } else {
      salesBySource.push({ source: null, orders: legacy.direct.orders, tickets: legacy.direct.tickets, revenue: canSeeFinancials ? legacy.direct.revenue : null });
    }
  }
  salesBySource.sort((a, b) => b.orders - a.orders);

  // Tickets sold per day (paid orders, by when they were placed) over the last 30 days.
  const days = lastDays(timezone);
  const trendRows = await prisma.$queryRaw<Array<{ day: string; orders: bigint; tickets: bigint }>>`
    SELECT to_char(o."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS day,
           COUNT(*)::bigint AS orders,
           COALESCE(SUM(o.quantity), 0)::bigint AS tickets
      FROM event_ticket_orders o
     WHERE o."eventId" = ${event.id}
       AND o.status = 'PAID'
       AND o."createdAt" >= ${new Date(Date.now() - (TREND_DAYS + 1) * 86_400_000)}
     GROUP BY 1
  `;
  const byDay = new Map(trendRows.map((row) => [row.day, row]));
  const salesTrend = days.map((day) => ({
    date: day,
    orders: Number(byDay.get(day)?.orders ?? 0) + (legacy.trend.get(day)?.orders ?? 0),
    tickets: Number(byDay.get(day)?.tickets ?? 0) + (legacy.trend.get(day)?.tickets ?? 0),
  }));

  const typeSales = await eventTypeSales(ticketTypes.map((type) => type.id), new Date());

  return res.json({
    event,
    salesTrend,
    salesBySource,
    registrations,
    tickets: {
      ...tickets,
      // Rate over tickets that can still be used: a refunded or cancelled ticket was never going to arrive, so
      // it must not lower the rate (the organizer dashboard's attendance rate uses the same definition).
      noShows: ticketNoShows(tickets.active, event.endDate),
      checkInRate: tickets.active + tickets.used ? Math.round((tickets.used / (tickets.active + tickets.used)) * 10000) / 100 : 0,
    },
    checkIns: { total: checkInCount + legacy.checkIns },
    orders: {
      paid: paidOrders + legacy.orders.paid,
      refunded: refundedOrders + legacy.orders.refunded,
      grossPaid: canSeeFinancials ? Number(paidRevenue?._sum.totalAmount ?? 0) + legacy.grossPaid : null,
      refundedAmount: canSeeFinancials ? Number(refundedRevenue?._sum.refundedAmount ?? 0) + legacy.refundedAmount : null,
      netTicketRevenue: canSeeFinancials
        ? Number(paidRevenue?._sum.totalAmount ?? 0) + legacy.grossPaid - (Number(refundedRevenue?._sum.refundedAmount ?? 0) + legacy.refundedAmount)
        : null,
    },
    ticketTypes: ticketTypes.map((type) => ({
      id: type.id,
      name: type.name,
      capacity: type.capacity,
      price: canSeeFinancials ? Number(type.price) : null,
      status: type.status,
      sold: typeSales.get(type.id)?.sold ?? 0,
      held: typeSales.get(type.id)?.held ?? 0,
      revenue: canSeeFinancials ? Math.round((typeSales.get(type.id)?.revenue ?? 0) * 100) / 100 : null,
    })),
  });
});


router.get("/:id/participants", async (req, res) => {
  const eventId = z.string().uuid().safeParse(req.params.id);
  if (!eventId.success) return res.status(400).json({ error: "Invalid event id" });

  const organizerIds = await organizerIdsWithPermission(req.user!, "event:view");
  const event = organizerIds.length
    ? await prisma.event.findFirst({
        where: { id: eventId.data, organizerId: { in: organizerIds }, archivedAt: null },
        select: {
          id: true,
          title: true,
          status: true,
          moduleEnablements: {
            where: { moduleType: { in: ["ANALYTICS", "PARTICIPANTS"] }, enabled: true },
            select: { moduleType: true },
          },
        },
      })
    : null;

  if (!event) return res.status(404).json({ error: "Event not found" });

  const enabledModules = new Set(event.moduleEnablements.map((module) => module.moduleType));
  if (!enabledModules.has("ANALYTICS")) {
    return res.status(409).json({ error: "Analytics module is not enabled for this event" });
  }
  if (!enabledModules.has("PARTICIPANTS")) {
    return res.status(409).json({ error: "Participants module is not enabled for this event" });
  }

  const participants = await prisma.eventParticipant.findMany({
    where: { eventId: event.id },
    select: {
      id: true,
      participantType: true,
      status: true,
      isPublic: true,
      name: true,
      title: true,
      organization: true,
      bio: true,
      email: true,
      website: true,
      photoUrl: true,
      archivedAt: true,
    },
  });

  const byType = new Map<string, number>();
  const byStatus = new Map<string, number>();
  let publicCount = 0;
  let profileCompleteCount = 0;

  for (const participant of participants) {
    byType.set(participant.participantType, (byType.get(participant.participantType) ?? 0) + 1);
    byStatus.set(participant.status, (byStatus.get(participant.status) ?? 0) + 1);
    if (participant.isPublic) publicCount++;

    const fields = [
      participant.name,
      participant.title,
      participant.organization,
      participant.bio,
      participant.email,
      participant.photoUrl,
    ];
    const completedFields = fields.filter((value) => Boolean(value?.trim())).length;
    if (completedFields === fields.length) profileCompleteCount++;
  }

  const participantIds = participants.map((participant) => participant.id);
  const [mediaCount, documentCount, contactCount, sessionLinkCount, sponsorAssignmentCount, vendorServiceLinkCount, activityCount] = await Promise.all([
    prisma.eventParticipantMedia.count({ where: { participantId: { in: participantIds }, active: true, archivedAt: null } }),
    prisma.eventParticipantDocument.count({ where: { participantId: { in: participantIds }, archivedAt: null } }),
    prisma.eventParticipantContact.count({ where: { participantId: { in: participantIds }, archivedAt: null } }),
    prisma.eventSessionSpeaker.count({ where: { participantId: { in: participantIds } } }),
    prisma.eventSponsorProfile.count({ where: { participantId: { in: participantIds }, packageId: { not: null } } }),
    prisma.eventVendorProfileService.count({ where: { profile: { participantId: { in: participantIds } } } }),
    participantIds.length
      ? prisma.auditLog.count({
          where: {
            OR: [
              { entityType: "EventParticipant", entityId: { in: participantIds } },
            ],
          },
        })
      : Promise.resolve(0),
  ]);

  const activeCount = byStatus.get("ACTIVE") ?? 0;
  const inactiveCount = byStatus.get("INACTIVE") ?? 0;
  const archivedCount = byStatus.get("ARCHIVED") ?? 0;

  return res.json({
    event: { id: event.id, title: event.title, status: event.status },
    participants: {
      total: participants.length,
      active: activeCount,
      inactive: inactiveCount,
      archived: archivedCount,
      public: publicCount,
      private: participants.length - publicCount,
      byType: Object.fromEntries([...byType.entries()].sort(([a], [b]) => a.localeCompare(b))),
      byStatus: Object.fromEntries([...byStatus.entries()].sort(([a], [b]) => a.localeCompare(b))),
    },
    profileCompleteness: {
      complete: profileCompleteCount,
      incomplete: participants.length - profileCompleteCount,
      rate: participants.length ? Math.round((profileCompleteCount / participants.length) * 10000) / 100 : 0,
    },
    engagement: {
      media: mediaCount,
      documents: documentCount,
      contacts: contactCount,
      scheduledSpeakerAssignments: sessionLinkCount,
      sponsorPackageAssignments: sponsorAssignmentCount,
      vendorServiceAssignments: vendorServiceLinkCount,
      activityEvents: activityCount,
    },
    generatedAt: new Date().toISOString(),
  });
});

export default router;
