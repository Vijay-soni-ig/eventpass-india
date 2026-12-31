import { Router } from "express";
import { EventExhibitorParticipationStatus, ParticipationStatus, Prisma } from "@prisma/client";
import type { User } from "@prisma/client";
import { z } from "zod";
import { addStamp, visitorAtStall } from "../lib/expoPass";
import { prisma } from "../lib/prisma";
import { optionalPhone } from "../lib/phone";
import { requireAuth } from "../middleware/auth";
import { exhibitorBusinessIdsWithPermission, organizerIdsWithPermission, isPlatformAdmin } from "../lib/access";
import { can, organizerCan, exhibitorCan } from "../lib/permissions";
import { logAudit } from "../lib/audit";
import { leadMutationRateLimit } from "../middleware/rateLimit";
import { escapeCsvCell, formatIstDateTime } from "../lib/csv";
import { lockOrganizerForEntitlement } from "../lib/entitlementService";

const router = Router();
router.use(requireAuth);

const leadInclude = {
  event: { select: { id: true, title: true, organizerId: true, eventType: true } },
  exhibitorBusiness: { select: { id: true, companyName: true } },
  exhibitionExhibitor: { select: { id: true, exhibitionId: true, status: true, business: { select: { id: true, companyName: true } } } },
  eventExhibitorParticipation: { select: { id: true, eventId: true, status: true, business: { select: { id: true, companyName: true } } } },
  stall: { select: { id: true, code: true, status: true } },
  visitorUser: { select: { id: true, fullName: true, email: true, phone: true } },
  registration: { select: { id: true, status: true, fullName: true, email: true } },
  ticket: { select: { id: true, ticketCode: true, status: true, attendeeName: true, attendeeEmail: true } },
  assignedToUser: { select: { id: true, fullName: true, email: true } },
  capturedByUser: { select: { id: true, fullName: true, email: true } },
  interactions: { orderBy: { createdAt: "desc" as const }, take: 20, include: { createdByUser: { select: { id: true, fullName: true, email: true } } } },
  followUps: { orderBy: { dueAt: "asc" as const }, include: { assignedToUser: { select: { id: true, fullName: true, email: true } } } },
};

const listSchema = z.object({
  eventId: z.string().optional(),
  exhibitorBusinessId: z.string().optional(),
  status: z.enum(["NEW","CONTACTED","INTERESTED","QUALIFIED","NEGOTIATION","CONVERTED","LOST","ARCHIVED"]).optional(),
  priority: z.enum(["LOW","MEDIUM","HIGH"]).optional(),
  source: z.enum(["QR_SCAN","MANUAL","REGISTRATION","TICKET_CHECK_IN","IMPORT"]).optional(),
  assignedToUserId: z.string().optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

async function authorizedEventIds(userId: string, permission: "lead:view" | "lead:capture" | "lead:manage") {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const organizerIds = await organizerIdsWithPermission(user, permission);
  // Resolve organizer and exhibitor permissions independently. In particular,
  // lead:manage must never fall back to lead:capture: exhibitor staff are
  // intentionally allowed to capture/view leads but not manage them.
  const exhibitorIds = await exhibitorBusinessIdsWithPermission(user, permission);
  if (organizerIds.length === 0 && exhibitorIds.length === 0) {
    return {
      organizerIds,
      exhibitorIds,
      organizerEventIds: [],
      exhibitorEventIds: [],
      exhibitorParticipationPairs: [] as Array<{ eventId: string; exhibitorBusinessId: string }>,
      eventIds: [],
      user,
    };
  }
  const events = await prisma.event.findMany({
    where: {
      OR: [
        ...(organizerIds.length ? [{ organizerId: { in: organizerIds } }] : []),
        ...(exhibitorIds.length ? [
          { exhibition: { exhibitionExhibitors: { some: { exhibitorBusinessId: { in: exhibitorIds }, status: ParticipationStatus.confirmed } } } },
          { exhibitorParticipations: { some: { exhibitorBusinessId: { in: exhibitorIds }, status: EventExhibitorParticipationStatus.CONFIRMED } } },
        ] : []),
      ],
      archivedAt: null,
      organizer: { suspended: false },
      moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
    },
    select: {
      id: true,
      organizerId: true,
      exhibition: {
        select: {
          exhibitionExhibitors: {
            where: { exhibitorBusinessId: { in: exhibitorIds }, status: ParticipationStatus.confirmed },
            select: { exhibitorBusinessId: true },
          },
        },
      },
      exhibitorParticipations: {
        where: { exhibitorBusinessId: { in: exhibitorIds }, status: EventExhibitorParticipationStatus.CONFIRMED },
        select: { exhibitorBusinessId: true },
      },
    },
  });
  const organizerEventIds = events.filter((event) => organizerIds.includes(event.organizerId)).map((event) => event.id);
  const exhibitorParticipationPairs = events.flatMap((event) => [
    ...(event.exhibition?.exhibitionExhibitors ?? []).map((participation) => ({
      eventId: event.id,
      exhibitorBusinessId: participation.exhibitorBusinessId,
    })),
    ...event.exhibitorParticipations.map((participation) => ({
      eventId: event.id,
      exhibitorBusinessId: participation.exhibitorBusinessId,
    })),
  ]);
  const exhibitorEventIds = [...new Set(exhibitorParticipationPairs.map((pair) => pair.eventId))];
  return {
    organizerIds,
    exhibitorIds,
    organizerEventIds,
    exhibitorEventIds,
    exhibitorParticipationPairs,
    eventIds: [...new Set([...organizerEventIds, ...exhibitorEventIds])],
    user,
  };
}

/**
 * Keep exhibitor authorization as exact Event/business pairs. Unioning Event
 * IDs and business IDs independently lets a multi-business user cross-read a
 * lead for a business that is not a confirmed participant in that Event.
 */
function leadAccessWhere(scope: Awaited<ReturnType<typeof authorizedEventIds>>) {
  const OR = [
    ...(scope.organizerEventIds.length ? [{ eventId: { in: scope.organizerEventIds } }] : []),
    ...scope.exhibitorParticipationPairs.map((pair) => ({
      eventId: pair.eventId,
      exhibitorBusinessId: pair.exhibitorBusinessId,
    })),
  ];
  // Prisma's empty OR has surprising no-filter behavior in some query
  // compositions. Make the deny-by-default case explicit and impossible.
  if (OR.length === 0) return { id: "__unauthorized_event_lead_scope__" };
  return { OR };
}

type EventLeadAccessScope = Awaited<ReturnType<typeof authorizedEventIds>>;

/**
 * Serialize sensitive Event Lead reads against membership revocation,
 * role changes, and tenant suspension. Candidate IDs are only a preflight:
 * current membership and permission are re-read while holding the same
 * parent-row locks used by exhibitor/organizer membership mutations.
 */
async function withCurrentLeadViewAccess<T>(
  user: User,
  operation: (tx: Prisma.TransactionClient, scope: EventLeadAccessScope) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const organizerCandidates = await organizerIdsWithPermission(user, "lead:view");
    const exhibitorCandidates = await exhibitorBusinessIdsWithPermission(user, "lead:view");
    const organizerIds: string[] = [];
    const exhibitorIds: string[] = [];

    if (isPlatformAdmin(user)) {
      organizerIds.push(...organizerCandidates);
      exhibitorIds.push(...exhibitorCandidates);
    } else {
      for (const businessId of [...exhibitorCandidates].sort()) {
        await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${businessId} FOR UPDATE`;
        const membership = await tx.exhibitorMembership.findFirst({
          where: {
            userId: user.id,
            exhibitorBusinessId: businessId,
            status: "active",
            business: { suspended: false },
          },
          select: { role: true, customPermissions: true },
        });
        if (membership && exhibitorCan(membership, "lead:view")) {
          exhibitorIds.push(businessId);
        }
      }

      for (const organizerId of [...organizerCandidates].sort()) {
        await lockOrganizerForEntitlement(tx, organizerId);
        const membership = await tx.organizerMembership.findFirst({
          where: {
            userId: user.id,
            organizerId,
            status: "active",
            organizer: { suspended: false },
          },
          select: { role: true, customPermissions: true },
        });
        if (membership && organizerCan(membership, "lead:view")) {
          organizerIds.push(organizerId);
        }
      }
    }

    const events = organizerIds.length || exhibitorIds.length
      ? await tx.event.findMany({
          where: {
            OR: [
              ...(organizerIds.length ? [{ organizerId: { in: organizerIds } }] : []),
              ...(exhibitorIds.length ? [
                {
                  exhibition: {
                    exhibitionExhibitors: {
                      some: { exhibitorBusinessId: { in: exhibitorIds }, status: ParticipationStatus.confirmed },
                    },
                  },
                },
                {
                  exhibitorParticipations: {
                    some: { exhibitorBusinessId: { in: exhibitorIds }, status: EventExhibitorParticipationStatus.CONFIRMED },
                  },
                },
              ] : []),
            ],
            archivedAt: null,
            organizer: { suspended: false },
            moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
          },
          select: {
            id: true,
            organizerId: true,
            exhibition: {
              select: {
                exhibitionExhibitors: {
                  where: { exhibitorBusinessId: { in: exhibitorIds }, status: ParticipationStatus.confirmed },
                  select: { exhibitorBusinessId: true },
                },
              },
            },
            exhibitorParticipations: {
              where: { exhibitorBusinessId: { in: exhibitorIds }, status: EventExhibitorParticipationStatus.CONFIRMED },
              select: { exhibitorBusinessId: true },
            },
          },
        })
      : [];

    const organizerEventIds = events
      .filter((event) => organizerIds.includes(event.organizerId))
      .map((event) => event.id);
    const exhibitorParticipationPairs = events.flatMap((event) => [
      ...(event.exhibition?.exhibitionExhibitors ?? []).map((participation) => ({
        eventId: event.id,
        exhibitorBusinessId: participation.exhibitorBusinessId,
      })),
      ...event.exhibitorParticipations.map((participation) => ({
        eventId: event.id,
        exhibitorBusinessId: participation.exhibitorBusinessId,
      })),
    ]);
    const exhibitorEventIds = [...new Set(exhibitorParticipationPairs.map((pair) => pair.eventId))];
    const scope: EventLeadAccessScope = {
      organizerIds,
      exhibitorIds,
      organizerEventIds,
      exhibitorEventIds,
      exhibitorParticipationPairs,
      eventIds: [...new Set([...organizerEventIds, ...exhibitorEventIds])],
      user,
    };

    return operation(tx, scope);
  });
}

async function assertEventAccess(userId: string, eventId: string, permission: "lead:view" | "lead:capture" | "lead:manage") {
  const scope = await authorizedEventIds(userId, permission);
  if (!scope.eventIds.includes(eventId)) return null;
  return scope;
}

/**
 * Serialize every Event Lead management mutation against tenant membership
 * changes. Tenant parent rows are locked in a stable order (business, then
 * organizer), and current membership/role/suspension/module/participation
 * state is re-read before the callback writes.
 */
async function withCurrentLeadManageAccess<T>(
  user: User,
  leadId: string,
  operation: (tx: Prisma.TransactionClient, lead: Prisma.EventLeadGetPayload<Prisma.EventLeadDefaultArgs>) => Promise<T>,
) {
  return prisma.$transaction(async (tx) => {
    const initial = await tx.eventLead.findUnique({
      where: { id: leadId },
      select: { id: true, eventId: true, exhibitorBusinessId: true },
    });
    if (!initial) return { kind: "not_found" as const };

    const event = await tx.event.findUnique({
      where: { id: initial.eventId },
      select: { id: true, organizerId: true, archivedAt: true, exhibition: { select: { id: true } } },
    });
    if (!event) return { kind: "not_found" as const };

    if (initial.exhibitorBusinessId) {
      await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${initial.exhibitorBusinessId} FOR UPDATE`;
    }
    await lockOrganizerForEntitlement(tx, event.organizerId);
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${event.id} FOR UPDATE`;

    const [organizerMembership, exhibitorMembership] = await Promise.all([
      tx.organizerMembership.findFirst({
        where: { userId: user.id, organizerId: event.organizerId, status: "active", organizer: { suspended: false } },
        select: { role: true, customPermissions: true },
      }),
      initial.exhibitorBusinessId
        ? tx.exhibitorMembership.findFirst({
            where: { userId: user.id, exhibitorBusinessId: initial.exhibitorBusinessId, status: "active", business: { suspended: false } },
            select: { role: true, customPermissions: true },
          })
        : Promise.resolve(null),
    ]);

    const isAdmin = user.platformRole === "super_admin";
    const organizerAllowed = !!organizerMembership && organizerCan(organizerMembership, "lead:manage");
    const exhibitorAllowed = !!exhibitorMembership && exhibitorCan(exhibitorMembership, "lead:manage");
    if (!isAdmin && !organizerAllowed && !exhibitorAllowed) return { kind: "not_found" as const };

    const currentLead = await tx.eventLead.findUnique({ where: { id: leadId } });
    if (!currentLead) return { kind: "not_found" as const };
    const currentEvent = await tx.event.findFirst({
      where: {
        id: currentLead.eventId,
        organizerId: event.organizerId,
        archivedAt: null,
        organizer: { suspended: false },
        moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
      },
      select: { id: true, exhibition: { select: { id: true } } },
    });
    if (!currentEvent) return { kind: "not_found" as const };
    if (!isAdmin && !organizerAllowed) {
      if (!currentLead.exhibitorBusinessId || !exhibitorAllowed) {
        return { kind: "not_found" as const };
      }
      if (currentEvent.exhibition) {
        const participation = await tx.exhibitionExhibitor.findFirst({
          where: {
            exhibitionId: currentEvent.exhibition.id,
            exhibitorBusinessId: currentLead.exhibitorBusinessId,
            status: ParticipationStatus.confirmed,
          },
          select: { id: true },
        });
        if (!participation) return { kind: "not_found" as const };
      } else {
        const candidate = await tx.eventExhibitorParticipation.findFirst({
          where: {
            ...(currentLead.eventExhibitorParticipationId ? { id: currentLead.eventExhibitorParticipationId } : {}),
            eventId: currentEvent.id,
            exhibitorBusinessId: currentLead.exhibitorBusinessId,
            status: EventExhibitorParticipationStatus.CONFIRMED,
          },
          select: { id: true },
        });
        if (!candidate) return { kind: "not_found" as const };
        await tx.$queryRaw`SELECT "id" FROM "event_exhibitor_participations" WHERE "id" = ${candidate.id} FOR UPDATE`;
        const participation = await tx.eventExhibitorParticipation.findFirst({
          where: {
            id: candidate.id,
            eventId: currentEvent.id,
            exhibitorBusinessId: currentLead.exhibitorBusinessId,
            status: EventExhibitorParticipationStatus.CONFIRMED,
          },
          select: { id: true },
        });
        if (!participation) return { kind: "not_found" as const };
      }
    }
    const value = await operation(tx, currentLead);
    return { kind: "ok" as const, value };
  });
}

/**
 * Ticket-based exhibitor capture is a sensitive write: serialize it against
 * membership changes, then re-read the membership, business suspension,
 * event module, participation, ticket and assignee inside the write transaction.
 */
async function createTicketLeadWithCurrentAccess(
  user: User,
  data: {
    eventId: string;
    ticketId: string;
    exhibitorBusinessId: string;
    exhibitionExhibitorId?: string;
    eventExhibitorParticipationId?: string;
    stallId?: string;
    priority: "LOW" | "MEDIUM" | "HIGH";
    notes?: string;
    assignedToUserId?: string;
  },
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${data.exhibitorBusinessId} FOR UPDATE`;

    const membership = await tx.exhibitorMembership.findFirst({
      where: {
        userId: user.id,
        exhibitorBusinessId: data.exhibitorBusinessId,
        status: "active",
        business: { suspended: false },
      },
      select: { role: true, customPermissions: true },
    });
    if (!membership || !exhibitorCan(membership, "lead:capture")) {
      return { kind: "forbidden" as const };
    }

    const initialEvent = await tx.event.findFirst({
      where: {
        id: data.eventId,
        archivedAt: null,
        organizer: { suspended: false },
        moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
      },
      select: { id: true, organizerId: true },
    });
    if (!initialEvent) return { kind: "invalid_event" as const };

    // Match Event-native participation's lock order: business, organizer,
    // Event, then participation. Re-read the Event after acquiring those locks.
    await lockOrganizerForEntitlement(tx, initialEvent.organizerId);
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${initialEvent.id} FOR UPDATE`;
    const event = await tx.event.findFirst({
      where: {
        id: initialEvent.id,
        organizerId: initialEvent.organizerId,
        archivedAt: null,
        organizer: { suspended: false },
        moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
      },
      select: { id: true, exhibition: { select: { id: true } } },
    });
    if (!event) return { kind: "invalid_event" as const };

    let exhibitionExhibitorId: string | null = null;
    let eventExhibitorParticipationId: string | null = null;
    let exhibitionId: string | null = null;
    if (event.exhibition) {
      if (data.eventExhibitorParticipationId) return { kind: "invalid_participation" as const };
      const participation = data.exhibitionExhibitorId
        ? await tx.exhibitionExhibitor.findFirst({
            where: {
              id: data.exhibitionExhibitorId,
              exhibitionId: event.exhibition.id,
              exhibitorBusinessId: data.exhibitorBusinessId,
              status: ParticipationStatus.confirmed,
            },
            select: { id: true },
          })
        : await tx.exhibitionExhibitor.findFirst({
            where: {
              exhibitionId: event.exhibition.id,
              exhibitorBusinessId: data.exhibitorBusinessId,
              status: ParticipationStatus.confirmed,
            },
            select: { id: true },
          });
      if (!participation) return { kind: "invalid_participation" as const };
      exhibitionExhibitorId = participation.id;
      exhibitionId = event.exhibition.id;
    } else {
      if (data.exhibitionExhibitorId) return { kind: "invalid_participation" as const };
      const candidate = await tx.eventExhibitorParticipation.findFirst({
        where: {
          ...(data.eventExhibitorParticipationId ? { id: data.eventExhibitorParticipationId } : {}),
          eventId: event.id,
          exhibitorBusinessId: data.exhibitorBusinessId,
          status: EventExhibitorParticipationStatus.CONFIRMED,
        },
        select: { id: true },
      });
      if (!candidate) return { kind: "invalid_participation" as const };
      await tx.$queryRaw`SELECT "id" FROM "event_exhibitor_participations" WHERE "id" = ${candidate.id} FOR UPDATE`;
      const participation = await tx.eventExhibitorParticipation.findFirst({
        where: {
          id: candidate.id,
          eventId: event.id,
          exhibitorBusinessId: data.exhibitorBusinessId,
          status: EventExhibitorParticipationStatus.CONFIRMED,
        },
        select: { id: true },
      });
      if (!participation) return { kind: "invalid_participation" as const };
      eventExhibitorParticipationId = participation.id;
    }

    if (data.stallId) {
      if (!event.exhibition || !exhibitionExhibitorId || !exhibitionId) return { kind: "invalid_stall" as const };
      const stall = await tx.stall.findFirst({
        where: { id: data.stallId, exhibitionId, exhibitionExhibitorId },
        select: { id: true },
      });
      if (!stall) return { kind: "invalid_stall" as const };
    }

    if (data.assignedToUserId) {
      const assignee = await tx.exhibitorMembership.findFirst({
        where: {
          userId: data.assignedToUserId,
          exhibitorBusinessId: data.exhibitorBusinessId,
          status: "active",
          business: { suspended: false },
        },
        select: { id: true },
      });
      if (!assignee) return { kind: "invalid_assignee" as const };
    }

    const ticketReference = await tx.eventTicket.findFirst({
      where: { id: data.ticketId, eventId: event.id },
      select: { id: true, eventTicketOrder: { select: { paymentId: true } } },
    });
    if (!ticketReference) return { kind: "invalid_ticket" as const };
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${ticketReference.eventTicketOrder.paymentId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "event_tickets" WHERE "id" = ${ticketReference.id} FOR UPDATE`;
    const ticket = await tx.eventTicket.findFirst({
      where: {
        id: ticketReference.id,
        eventId: event.id,
        status: "USED",
        checkedInAt: { not: null },
        checkIns: { some: { eventId: event.id } },
        eventTicketOrder: {
          is: {
            status: "PAID",
            payment: { is: { status: { in: ["paid", "partially_refunded"] } } },
          },
        },
      },
      select: { id: true, userId: true, attendeeName: true, attendeeEmail: true, attendeePhone: true },
    });
    if (!ticket) return { kind: "invalid_ticket" as const };

    const lead = await tx.eventLead.create({
      data: {
        eventId: data.eventId,
        exhibitorBusinessId: data.exhibitorBusinessId,
        exhibitionExhibitorId,
        eventExhibitorParticipationId,
        stallId: data.stallId,
        visitorUserId: ticket.userId,
        ticketId: ticket.id,
        visitorName: ticket.attendeeName,
        visitorEmail: ticket.attendeeEmail || null,
        visitorPhone: ticket.attendeePhone,
        source: "TICKET_CHECK_IN",
        priority: data.priority,
        notes: data.notes,
        assignedToUserId: data.assignedToUserId,
        capturedByUserId: user.id,
      },
      select: { id: true },
    });
    return { kind: "created" as const, leadId: lead.id };
  });
}

const createSchema = z.object({
  eventId: z.string(),
  exhibitorBusinessId: z.string().optional(),
  exhibitionExhibitorId: z.string().optional(),
  eventExhibitorParticipationId: z.string().optional(),
  stallId: z.string().optional(),
  visitorUserId: z.string().optional(),
  registrationId: z.string().optional(),
  ticketId: z.string().optional(),
  visitorName: z.string().trim().min(1).max(200),
  visitorEmail: z.string().email().optional(),
  visitorPhone: optionalPhone,
  companyName: z.string().trim().max(200).optional(),
  source: z.enum(["QR_SCAN","MANUAL","REGISTRATION","IMPORT"]).default("MANUAL"),
  priority: z.enum(["LOW","MEDIUM","HIGH"]).default("MEDIUM"),
  notes: z.string().trim().max(5000).optional(),
  assignedToUserId: z.string().optional(),
});

router.get("/", async (req, res) => {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, exhibitorBusinessId, status, priority, source, assignedToUserId, search, page, pageSize } = parsed.data;

  const result = await withCurrentLeadViewAccess(req.user!, async (tx, scope) => {
    if (!scope.eventIds.length) {
      return { leads: [], pagination: { page, pageSize, total: 0, totalPages: 0 } };
    }

    const where = {
      AND: [
        leadAccessWhere(scope),
        { eventId: eventId && scope.eventIds.includes(eventId) ? eventId : eventId ? "__unauthorized__" : { in: scope.eventIds } },
        ...(exhibitorBusinessId
          ? [{ exhibitorBusinessId: scope.exhibitorIds.includes(exhibitorBusinessId) || (!!eventId && scope.organizerEventIds.includes(eventId)) ? exhibitorBusinessId : "__unauthorized__" }]
          : []),
        ...(status ? [{ status }] : [{ archivedAt: null }]),
        ...(priority ? [{ priority }] : []),
        ...(source ? [{ source }] : []),
        ...(assignedToUserId ? [{ assignedToUserId }] : []),
        ...(search ? [{ OR: [
          { visitorName: { contains: search, mode: "insensitive" as const } },
          { visitorEmail: { contains: search, mode: "insensitive" as const } },
          { visitorPhone: { contains: search, mode: "insensitive" as const } },
          { companyName: { contains: search, mode: "insensitive" as const } },
        ] }] : []),
      ],
    };
    const [total, leads] = await Promise.all([
      tx.eventLead.count({ where }),
      tx.eventLead.findMany({
        where,
        include: leadInclude,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { leads, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  });

  res.json(result);
});

router.get("/follow-ups", async (req, res) => {
  const parsed = z.object({
    exhibitorBusinessId: z.string().optional(),
    due: z.enum(["OVERDUE", "TODAY", "UPCOMING", "ALL"]).default("ALL"),
    assignedToMe: z.enum(["true", "false"]).default("false"),
    timeZone: z.string().trim().min(1).max(80).default("Asia/Kolkata"),
    search: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const result = await withCurrentLeadViewAccess(req.user!, async (tx, scope) => {
    const businessIds = parsed.data.exhibitorBusinessId
      ? scope.exhibitorIds.filter((id) => id === parsed.data.exhibitorBusinessId)
      : scope.exhibitorIds;
    const participationPairs = scope.exhibitorParticipationPairs.filter((pair) => businessIds.includes(pair.exhibitorBusinessId));
    if (!businessIds.length || !participationPairs.length) {
      return { followUps: [], pagination: { page: parsed.data.page, pageSize: parsed.data.pageSize, total: 0, totalPages: 0 } };
    }

    const now = new Date();
    let timeZoneFormatter: Intl.DateTimeFormat;
    try {
      timeZoneFormatter = new Intl.DateTimeFormat("en-US", {
        timeZone: parsed.data.timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
      timeZoneFormatter.format(now);
    } catch {
      return { error: "Invalid time zone" as const };
    }
    const startOfDayInTimeZone = (dayOffset: number) => {
      const dateParts = new Intl.DateTimeFormat("en-US", {
        timeZone: parsed.data.timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(now);
      const part = (type: string) => dateParts.find((item) => item.type === type)?.value ?? "0";
      const targetDate = new Date(Date.UTC(Number(part("year")), Number(part("month")) - 1, Number(part("day")) + dayOffset));
      const naiveUtcMidnight = Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate());
      const wallParts = timeZoneFormatter.formatToParts(new Date(naiveUtcMidnight));
      const wallPart = (type: string) => Number(wallParts.find((item) => item.type === type)?.value ?? "0");
      const wallTimeAsUtc = Date.UTC(
        wallPart("year"),
        wallPart("month") - 1,
        wallPart("day"),
        wallPart("hour"),
        wallPart("minute"),
        wallPart("second"),
      );
      return new Date(naiveUtcMidnight - (wallTimeAsUtc - naiveUtcMidnight));
    };
    const startOfToday = startOfDayInTimeZone(0);
    const startOfTomorrow = startOfDayInTimeZone(1);
    const dueAt = parsed.data.due === "OVERDUE"
      ? { lt: startOfToday }
      : parsed.data.due === "TODAY"
        ? { gte: startOfToday, lt: startOfTomorrow }
        : parsed.data.due === "UPCOMING"
          ? { gte: startOfTomorrow }
          : undefined;

    const where: Prisma.EventLeadFollowUpWhereInput = {
      status: "OPEN",
      ...(dueAt ? { dueAt } : {}),
      ...(parsed.data.assignedToMe === "true" ? { assignedToUserId: req.user!.id } : {}),
      lead: {
        AND: [
          participationPairs.length
            ? { OR: participationPairs.map((pair) => ({ eventId: pair.eventId, exhibitorBusinessId: pair.exhibitorBusinessId })) }
            : { id: "__unauthorized_event_lead_follow_up_scope__" },
          { archivedAt: null, status: { not: "ARCHIVED" } },
          ...(parsed.data.search ? [{
            OR: [
              { visitorName: { contains: parsed.data.search, mode: "insensitive" as const } },
              { visitorEmail: { contains: parsed.data.search, mode: "insensitive" as const } },
              { visitorPhone: { contains: parsed.data.search, mode: "insensitive" as const } },
              { companyName: { contains: parsed.data.search, mode: "insensitive" as const } },
            ],
          }] : []),
        ],
      },
    };
    const [total, followUps] = await Promise.all([
      tx.eventLeadFollowUp.count({ where }),
      tx.eventLeadFollowUp.findMany({
        where,
        include: {
          assignedToUser: { select: { id: true, fullName: true, email: true } },
          lead: {
            select: {
              id: true,
              visitorName: true,
              visitorEmail: true,
              visitorPhone: true,
              status: true,
              priority: true,
              event: { select: { id: true, title: true } },
              stall: { select: { code: true } },
              exhibitorBusiness: { select: { id: true, companyName: true } },
            },
          },
        },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        skip: (parsed.data.page - 1) * parsed.data.pageSize,
        take: parsed.data.pageSize,
      }),
    ]);
    return {
      followUps,
      pagination: {
        page: parsed.data.page,
        pageSize: parsed.data.pageSize,
        total,
        totalPages: Math.ceil(total / parsed.data.pageSize),
      },
    };
  });

  if ("error" in result) return res.status(400).json({ error: result.error });
  return res.json(result);
});

router.get("/analytics", async (req, res) => {
  const businessId = typeof req.query.exhibitorBusinessId === "string" ? req.query.exhibitorBusinessId : undefined;
  const result = await withCurrentLeadViewAccess(req.user!, async (tx, scope) => {
    // Exhibitor CRM analytics must never aggregate organizer-wide event data.
    const allowedBusinessIds = businessId
      ? scope.exhibitorIds.filter((id) => id === businessId)
      : scope.exhibitorIds;
    const participationPairs = scope.exhibitorParticipationPairs.filter((pair) => allowedBusinessIds.includes(pair.exhibitorBusinessId));
    // No access to the requested business (or none at all) is an authorization failure.
    if (allowedBusinessIds.length === 0) return null;
    // Authorized, but not yet participating in any Universal Event: that is "no leads yet", not "forbidden".
    // Returning 403 here made the exhibitor Leads page show a permission error for brand-new exhibitors.
    if (participationPairs.length === 0) {
      return { totalLeads: 0, newLeads: 0, contactedLeads: 0, convertedLeads: 0, lostLeads: 0, conversionRate: 0, followUpsDue: 0, visitorsInteractedWith: 0 };
    }

    const where: Prisma.EventLeadWhereInput = {
      OR: participationPairs.map((pair) => ({ eventId: pair.eventId, exhibitorBusinessId: pair.exhibitorBusinessId })),
      archivedAt: null,
      status: { not: "ARCHIVED" },
    };
    const [totalLeads, newLeads, contactedLeads, convertedLeads, lostLeads, followUpsDue, visitorsInteractedWith] = await Promise.all([
      tx.eventLead.count({ where }),
      tx.eventLead.count({ where: { ...where, status: "NEW" } }),
      tx.eventLead.count({ where: { ...where, status: "CONTACTED" } }),
      tx.eventLead.count({ where: { ...where, status: "CONVERTED" } }),
      tx.eventLead.count({ where: { ...where, status: "LOST" } }),
      tx.eventLeadFollowUp.count({
        where: {
          status: "OPEN",
          dueAt: { lte: new Date() },
          lead: {
            OR: participationPairs.map((pair) => ({ eventId: pair.eventId, exhibitorBusinessId: pair.exhibitorBusinessId })),
            archivedAt: null,
            status: { not: "ARCHIVED" },
          },
        },
      }),
      tx.eventLead.count({ where: { ...where, interactions: { some: {} } } }),
    ]);
    return {
      totalLeads,
      newLeads,
      contactedLeads,
      convertedLeads,
      lostLeads,
      conversionRate: totalLeads > 0 ? convertedLeads / totalLeads : 0,
      followUpsDue,
      visitorsInteractedWith,
    };
  });
  if (!result) return res.status(403).json({ error: "You do not have permission to view lead analytics for this exhibitor" });
  return res.json(result);
});

/** The same scan puts the stall's stamp on the visitor's Expo Pass, and says which offers staff can hand over. A problem here never loses the lead. */
async function stampAtStall({ eventId, exhibitorBusinessId, ticketId }: { eventId: string; exhibitorBusinessId: string; ticketId: string }) {
  try {
    const ticket = await prisma.eventTicket.findFirst({ where: { id: ticketId, eventId }, select: { userId: true } });
    if (!ticket) return null;
    const stamp = await addStamp({ eventId, exhibitorBusinessId, userId: ticket.userId, method: "STALL_SCAN" });
    if (stamp.kind !== "stamped" && stamp.kind !== "already") return null;
    return await visitorAtStall(eventId, exhibitorBusinessId, ticket.userId);
  } catch (error) {
    console.error(JSON.stringify({ event: "expo_pass_stamp_failed", eventId, message: error instanceof Error ? error.message : "unknown" }));
    return null;
  }
}

const ticketLeadCaptureSchema = z.object({
  eventId: z.string(),
  ticketId: z.string(),
  exhibitorBusinessId: z.string(),
  exhibitionExhibitorId: z.string().optional(),
  eventExhibitorParticipationId: z.string().optional(),
  stallId: z.string().optional(),
  priority: z.enum(["LOW","MEDIUM","HIGH"]).default("MEDIUM"),
  notes: z.string().trim().max(5000).optional(),
  assignedToUserId: z.string().optional(),
});

router.post("/from-ticket", leadMutationRateLimit, async (req, res) => {
  const parsed = ticketLeadCaptureSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid lead capture request" });

  const data = parsed.data;
  const scope = await assertEventAccess(req.user!.id, data.eventId, "lead:capture");
  if (!scope || !scope.exhibitorParticipationPairs.some((pair) =>
    pair.eventId === data.eventId && pair.exhibitorBusinessId === data.exhibitorBusinessId
  )) {
    return res.status(403).json({ error: "You do not have permission to capture leads for this exhibitor" });
  }

  let result;
  try {
    result = await createTicketLeadWithCurrentAccess(req.user!, data);
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    const existing = await prisma.eventLead.findFirst({
      where: { eventId: data.eventId, exhibitorBusinessId: data.exhibitorBusinessId, ticketId: data.ticketId },
      select: { id: true },
    });
    if (!existing) return res.status(409).json({ error: "Lead capture conflicted; please retry" });
    return res.status(200).json({ leadId: existing.id, duplicate: true, expoPass: await stampAtStall(data) });
  }

  if (result.kind === "forbidden") return res.status(403).json({ error: "Exhibitor access changed. Refresh and try again." });
  if (result.kind === "invalid_event") return res.status(400).json({ error: "Event is not available for lead capture" });
  if (result.kind === "invalid_participation") return res.status(403).json({ error: "You are not a confirmed exhibitor for this event" });
  if (result.kind === "invalid_ticket") return res.status(400).json({ error: "Only a checked-in ticket for this event can be captured as a lead" });
  if (result.kind === "invalid_stall") return res.status(400).json({ error: "Lead stall is invalid for this exhibitor" });
  if (result.kind === "invalid_assignee") return res.status(400).json({ error: "Assigned user must belong to the exhibitor business" });

  const lead = await prisma.eventLead.findUnique({ where: { id: result.leadId }, include: leadInclude });
  if (!lead) return res.status(500).json({ error: "Lead was created but could not be loaded" });

  await logAudit({
    actorUserId: req.user!.id,
    action: "event_lead.captured_from_ticket",
    entityType: "EventLead",
    entityId: lead.id,
    metadata: { eventId: data.eventId, ticketId: data.ticketId, exhibitorBusinessId: data.exhibitorBusinessId },
  });

  return res.status(201).json({ lead, duplicate: false, expoPass: await stampAtStall(data) });
});

router.get("/export", async (req, res) => {
  const parsed = z.object({
    search: z.string().trim().max(120).optional(),
    status: z.enum(["NEW","CONTACTED","INTERESTED","QUALIFIED","NEGOTIATION","CONVERTED","LOST","ARCHIVED"]).optional(),
    priority: z.enum(["LOW","MEDIUM","HIGH"]).optional(),
    exhibitorBusinessId: z.string().optional(),
  }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const candidateIds = await exhibitorBusinessIdsWithPermission(req.user!, "lead:export");
  const requestedIds = parsed.data.exhibitorBusinessId
    ? candidateIds.filter((id) => id === parsed.data.exhibitorBusinessId)
    : candidateIds;
  if (requestedIds.length === 0) return res.status(403).json({ error: "You do not have permission to export leads for this exhibitor" });

  const leads = await prisma.$transaction(async (tx) => {
    let allowedIds = [...new Set(requestedIds)].sort();
    if (!isPlatformAdmin(req.user!)) {
      await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" IN (${Prisma.join(allowedIds)}) ORDER BY "id" FOR UPDATE`;
      const memberships = await tx.exhibitorMembership.findMany({
        where: { userId: req.user!.id, exhibitorBusinessId: { in: allowedIds }, status: "active", business: { suspended: false } },
        select: { exhibitorBusinessId: true, role: true, customPermissions: true },
      });
      allowedIds = memberships.filter((membership) => exhibitorCan(membership, "lead:export")).map((membership) => membership.exhibitorBusinessId);
    }
    if (allowedIds.length === 0) return null;
    const activeEvents = await tx.event.findMany({
      where: {
        archivedAt: null,
        organizer: { suspended: false },
        moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
        OR: [
          {
            exhibition: {
              exhibitionExhibitors: {
                some: { exhibitorBusinessId: { in: allowedIds }, status: ParticipationStatus.confirmed },
              },
            },
          },
          {
            exhibitorParticipations: {
              some: { exhibitorBusinessId: { in: allowedIds }, status: EventExhibitorParticipationStatus.CONFIRMED },
            },
          },
        ],
      },
      select: {
        id: true,
        exhibition: {
          select: {
            exhibitionExhibitors: {
              where: { exhibitorBusinessId: { in: allowedIds }, status: ParticipationStatus.confirmed },
              select: { exhibitorBusinessId: true },
            },
          },
        },
        exhibitorParticipations: {
          where: { exhibitorBusinessId: { in: allowedIds }, status: EventExhibitorParticipationStatus.CONFIRMED },
          select: { exhibitorBusinessId: true },
        },
      },
    });
    const participationPairs = activeEvents.flatMap((event) => [
      ...(event.exhibition?.exhibitionExhibitors ?? []).map((participation) => ({
        eventId: event.id,
        exhibitorBusinessId: participation.exhibitorBusinessId,
      })),
      ...event.exhibitorParticipations.map((participation) => ({
        eventId: event.id,
        exhibitorBusinessId: participation.exhibitorBusinessId,
      })),
    ]);
    const participationPairScope: Prisma.EventLeadWhereInput = participationPairs.length
      ? { OR: participationPairs.map((pair) => ({ eventId: pair.eventId, exhibitorBusinessId: pair.exhibitorBusinessId })) }
      : { id: "__unauthorized_event_lead_export_scope__" };
    const where: Prisma.EventLeadWhereInput = {
      AND: [
        participationPairScope,
        parsed.data.status ? { status: parsed.data.status } : { status: { not: "ARCHIVED" as const } },
        ...(parsed.data.priority ? [{ priority: parsed.data.priority }] : []),
        ...(parsed.data.search ? [{
          OR: [
            { visitorName: { contains: parsed.data.search, mode: "insensitive" as const } },
            { visitorEmail: { contains: parsed.data.search, mode: "insensitive" as const } },
            { visitorPhone: { contains: parsed.data.search, mode: "insensitive" as const } },
            { companyName: { contains: parsed.data.search, mode: "insensitive" as const } },
          ],
        }] : []),
      ],
    };
    const count = await tx.eventLead.count({ where });
    if (count > 10000) return { tooMany: true as const };
    const records = await tx.eventLead.findMany({
      where,
      include: {
        event: { select: { title: true } },
        stall: { select: { code: true } },
        assignedToUser: { select: { fullName: true, email: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10000,
    });
    return { records };
  });
  if (!leads) return res.status(403).json({ error: "You do not have permission to export leads for this exhibitor" });
  if ("tooMany" in leads) return res.status(413).json({ error: "Export is limited to 10,000 leads. Apply filters and try again." });

  const header = ["Visitor", "Email", "Phone", "Event", "Stall", "Status", "Priority", "Source", "Assigned To", "Captured At (IST)"];
  const rows = leads.records.map((lead) => [
    lead.visitorName,
    lead.visitorEmail ?? "",
    lead.visitorPhone ?? "",
    lead.event.title,
    lead.stall?.code ?? "",
    lead.status,
    lead.priority,
    lead.source,
    lead.assignedToUser?.fullName ?? lead.assignedToUser?.email ?? "",
    formatIstDateTime(lead.createdAt),
  ].map(escapeCsvCell).join(","));
  await logAudit({
    actorUserId: req.user!.id,
    action: "event_lead.exported",
    entityType: "EventLead",
    metadata: { count: leads.records.length, exhibitorBusinessIds: requestedIds },
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="event-leads-${Date.now()}.csv"`);
  return res.send([header.map(escapeCsvCell).join(","), ...rows].join("\n"));
});

router.get("/:id", async (req, res) => {
  const requestedBusinessId = typeof req.query.exhibitorBusinessId === "string" ? req.query.exhibitorBusinessId : undefined;
  const lead = await withCurrentLeadViewAccess(req.user!, async (tx, scope) => {
    if (!scope.eventIds.length) return null;
    if (requestedBusinessId && !scope.exhibitorIds.includes(requestedBusinessId)) return null;
    return tx.eventLead.findFirst({
      where: {
        AND: [
          { id: req.params.id },
          ...(requestedBusinessId ? [{ exhibitorBusinessId: requestedBusinessId }] : []),
          leadAccessWhere(scope),
        ],
      },
      include: leadInclude,
    });
  });
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  res.json({ lead });
});

router.post("/", leadMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const data = parsed.data;
  if (data.exhibitionExhibitorId && data.eventExhibitorParticipationId) {
    return res.status(400).json({ error: "Only one exhibitor participation type may be supplied" });
  }
  const scope = await assertEventAccess(req.user!.id, data.eventId, "lead:manage");
  if (!scope) return res.status(403).json({ error: "You do not have permission to capture leads for this event" });

  const event = await prisma.event.findUnique({
    where: { id: data.eventId },
    select: { id: true, organizerId: true, exhibition: { select: { id: true } } },
  });
  if (!event) return res.status(404).json({ error: "Event not found" });

  let exhibitionParticipation = data.exhibitionExhibitorId
    ? await prisma.exhibitionExhibitor.findUnique({
        where: { id: data.exhibitionExhibitorId },
        select: { id: true, exhibitionId: true, exhibitorBusinessId: true, status: true },
      })
    : null;
  let eventParticipation = data.eventExhibitorParticipationId
    ? await prisma.eventExhibitorParticipation.findUnique({
        where: { id: data.eventExhibitorParticipationId },
        select: { id: true, eventId: true, exhibitorBusinessId: true, status: true },
      })
    : null;

  if (data.exhibitionExhibitorId && (
    !event.exhibition ||
    !exhibitionParticipation ||
    exhibitionParticipation.status !== ParticipationStatus.confirmed ||
    event.exhibition.id !== exhibitionParticipation.exhibitionId
  )) {
    return res.status(400).json({ error: "Lead exhibitor participation is invalid for this event" });
  }
  if (data.eventExhibitorParticipationId && (
    event.exhibition ||
    !eventParticipation ||
    eventParticipation.status !== EventExhibitorParticipationStatus.CONFIRMED ||
    eventParticipation.eventId !== event.id
  )) {
    return res.status(400).json({ error: "Event exhibitor participation is invalid for this event" });
  }
  if (data.exhibitorBusinessId && exhibitionParticipation && exhibitionParticipation.exhibitorBusinessId !== data.exhibitorBusinessId) {
    return res.status(400).json({ error: "Exhibitor business does not match participation" });
  }
  if (data.exhibitorBusinessId && eventParticipation && eventParticipation.exhibitorBusinessId !== data.exhibitorBusinessId) {
    return res.status(400).json({ error: "Exhibitor business does not match participation" });
  }
  const leadBusinessId = data.exhibitorBusinessId ?? exhibitionParticipation?.exhibitorBusinessId ?? eventParticipation?.exhibitorBusinessId;

  if (leadBusinessId) {
    if (event.exhibition) {
      if (eventParticipation) return res.status(400).json({ error: "Standalone Event participation cannot be attached to an Exhibition lead" });
      if (!exhibitionParticipation) {
        exhibitionParticipation = await prisma.exhibitionExhibitor.findFirst({
          where: {
            exhibitionId: event.exhibition.id,
            exhibitorBusinessId: leadBusinessId,
            status: ParticipationStatus.confirmed,
          },
          select: { id: true, exhibitionId: true, exhibitorBusinessId: true, status: true },
        });
      }
      if (
        !exhibitionParticipation ||
        exhibitionParticipation.status !== ParticipationStatus.confirmed ||
        exhibitionParticipation.exhibitionId !== event.exhibition.id ||
        exhibitionParticipation.exhibitorBusinessId !== leadBusinessId
      ) {
        return res.status(400).json({ error: "Lead exhibitor must have confirmed participation in this event" });
      }
    } else {
      if (exhibitionParticipation) return res.status(400).json({ error: "Exhibition participation cannot be attached to a standalone Event lead" });
      if (!eventParticipation) {
        eventParticipation = await prisma.eventExhibitorParticipation.findFirst({
          where: { eventId: event.id, exhibitorBusinessId: leadBusinessId, status: EventExhibitorParticipationStatus.CONFIRMED },
          select: { id: true, eventId: true, exhibitorBusinessId: true, status: true },
        });
      }
      if (
        !eventParticipation ||
        eventParticipation.status !== EventExhibitorParticipationStatus.CONFIRMED ||
        eventParticipation.eventId !== event.id ||
        eventParticipation.exhibitorBusinessId !== leadBusinessId
      ) {
        return res.status(400).json({ error: "Lead exhibitor must have confirmed participation in this event" });
      }
    }
  }

  const hasBusinessEventAccess = !!leadBusinessId && scope.exhibitorParticipationPairs.some((pair) =>
    pair.eventId === data.eventId && pair.exhibitorBusinessId === leadBusinessId
  );
  if (!scope.organizerEventIds.includes(data.eventId) && !hasBusinessEventAccess) {
    return res.status(403).json({ error: "Exhibitors may only create leads for their own business on events they do not organize" });
  }
  if (data.stallId) {
    const stall = await prisma.stall.findUnique({
      where: { id: data.stallId },
      select: { id: true, exhibitionId: true, exhibitionExhibitorId: true },
    });
    if (
      !stall ||
      !event.exhibition?.id ||
      stall.exhibitionId !== event.exhibition.id ||
      (exhibitionParticipation && stall.exhibitionExhibitorId !== exhibitionParticipation.id)
    ) {
      return res.status(400).json({ error: "Lead stall is invalid for this event" });
    }
  }
  if (data.registrationId) {
    const registration = await prisma.eventRegistration.findUnique({
      where: { id: data.registrationId },
      select: { id: true, eventId: true, userId: true, fullName: true, email: true, phone: true },
    });
    if (!registration || registration.eventId !== data.eventId) return res.status(400).json({ error: "Registration does not belong to this event" });
    if (data.visitorUserId && registration.userId && registration.userId !== data.visitorUserId) {
      return res.status(400).json({ error: "Visitor account does not match the event registration" });
    }
  }
  let linkedTicketPaymentId: string | null = null;
  if (data.ticketId) {
    const ticket = await prisma.eventTicket.findUnique({
      where: { id: data.ticketId },
      include: {
        eventTicketOrder: {
          select: { status: true, payment: { select: { id: true, status: true } } },
        },
      },
    });
    if (
      !ticket ||
      ticket.eventId !== data.eventId ||
      !["ACTIVE", "USED"].includes(ticket.status) ||
      ticket.eventTicketOrder.status !== "PAID" ||
      ticket.eventTicketOrder.payment.status !== "paid"
    ) {
      return res.status(400).json({ error: "Ticket is invalid for this event" });
    }
    linkedTicketPaymentId = ticket.eventTicketOrder.payment.id;
    if (data.visitorUserId && ticket.userId && ticket.userId !== data.visitorUserId) {
      return res.status(400).json({ error: "Visitor account does not match the event ticket" });
    }
  }

  if (data.visitorUserId) {
    const visitor = await prisma.user.findUnique({
      where: { id: data.visitorUserId },
      select: { id: true, userType: true },
    });
    if (!visitor || visitor.userType !== "visitor") {
      return res.status(400).json({ error: "Visitor account must reference an existing visitor user" });
    }
  }

  // One visitor, one lead per exhibitor per event: besides the ticket and
  // registration, a repeat email or phone is the same person typed in again.
  const identityMatches = [
    ...(data.ticketId ? [{ ticketId: data.ticketId }] : []),
    ...(data.registrationId ? [{ registrationId: data.registrationId }] : []),
    ...(data.visitorEmail ? [{ visitorEmail: { equals: data.visitorEmail, mode: "insensitive" as const } }] : []),
    ...(data.visitorPhone ? [{ visitorPhone: data.visitorPhone }] : []),
  ];
  const duplicate = identityMatches.length
    ? await prisma.eventLead.findFirst({
        where: { eventId: data.eventId, exhibitorBusinessId: leadBusinessId ?? null, OR: identityMatches },
        select: { id: true },
      })
    : null;
  if (duplicate) return res.status(409).json({ error: "This visitor is already in your leads for this event", leadId: duplicate.id });

  const lead = await prisma.$transaction(async (tx) => {
    if (leadBusinessId) {
      await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${leadBusinessId} FOR UPDATE`;
    }
    await lockOrganizerForEntitlement(tx, event.organizerId);
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${event.id} FOR UPDATE`;

    const [organizerMembership, exhibitorMembership] = await Promise.all([
      tx.organizerMembership.findFirst({
        where: { userId: req.user!.id, organizerId: event.organizerId, status: "active", organizer: { suspended: false } },
        select: { role: true, customPermissions: true },
      }),
      leadBusinessId ? tx.exhibitorMembership.findFirst({
        where: { userId: req.user!.id, exhibitorBusinessId: leadBusinessId, status: "active", business: { suspended: false } },
        select: { role: true, customPermissions: true },
      }) : null,
    ]);
    const platformAdmin = req.user!.platformRole === "super_admin";
    const organizerAllowed = !!organizerMembership && organizerCan(organizerMembership, "lead:manage");
    const exhibitorAllowed = !!exhibitorMembership && exhibitorCan(exhibitorMembership, "lead:manage");
    if (!platformAdmin && !organizerAllowed && !exhibitorAllowed) return null;

    // Serialize ticket-linked lead creation with refund finalization. Refunds
    // lock payment first, then ticket; re-read current order/payment/ticket.
    if (data.ticketId) {
      if (!linkedTicketPaymentId) return null;
      await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${linkedTicketPaymentId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "event_tickets" WHERE "id" = ${data.ticketId} FOR UPDATE`;
      const currentTicket = await tx.eventTicket.findFirst({
        where: {
          id: data.ticketId,
          eventId: data.eventId,
          status: { in: ["ACTIVE", "USED"] },
          eventTicketOrder: {
            is: {
              status: "PAID",
              payment: { is: { status: { in: ["paid", "partially_refunded"] } } },
            },
          },
        },
        select: { id: true },
      });
      if (!currentTicket) return null;
    }

    const currentEvent = await tx.event.findFirst({
      where: {
        id: data.eventId,
        organizerId: event.organizerId,
        archivedAt: null,
        organizer: { suspended: false },
        moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
      },
      select: { id: true, exhibition: { select: { id: true } } },
    });
    if (!currentEvent) return null;

    let currentExhibitionParticipationId: string | null = null;
    let currentEventParticipationId: string | null = null;
    if (leadBusinessId) {
      if (currentEvent.exhibition) {
        if (data.eventExhibitorParticipationId) return null;
        const currentParticipation = await tx.exhibitionExhibitor.findFirst({
          where: {
            ...(data.exhibitionExhibitorId ? { id: data.exhibitionExhibitorId } : {}),
            exhibitionId: currentEvent.exhibition.id,
            exhibitorBusinessId: leadBusinessId,
            status: ParticipationStatus.confirmed,
          },
          select: { id: true },
        });
        if (!currentParticipation) return null;
        currentExhibitionParticipationId = currentParticipation.id;
      } else {
        if (data.exhibitionExhibitorId) return null;
        const candidate = await tx.eventExhibitorParticipation.findFirst({
          where: {
            ...(data.eventExhibitorParticipationId ? { id: data.eventExhibitorParticipationId } : {}),
            eventId: currentEvent.id,
            exhibitorBusinessId: leadBusinessId,
            status: EventExhibitorParticipationStatus.CONFIRMED,
          },
          select: { id: true },
        });
        if (!candidate) return null;
        await tx.$queryRaw`SELECT "id" FROM "event_exhibitor_participations" WHERE "id" = ${candidate.id} FOR UPDATE`;
        const currentParticipation = await tx.eventExhibitorParticipation.findFirst({
          where: {
            id: candidate.id,
            eventId: currentEvent.id,
            exhibitorBusinessId: leadBusinessId,
            status: EventExhibitorParticipationStatus.CONFIRMED,
          },
          select: { id: true },
        });
        if (!currentParticipation) return null;
        currentEventParticipationId = currentParticipation.id;
      }
    }
    if (!organizerAllowed && !platformAdmin && (!leadBusinessId || !exhibitorAllowed)) return null;

    if (data.stallId) {
      const stall = await tx.stall.findFirst({
        where: {
          id: data.stallId,
          exhibitionId: currentEvent.exhibition?.id ?? "__none__",
          exhibitionExhibitorId: currentExhibitionParticipationId ?? "__none__",
        },
        select: { id: true },
      });
      if (!stall) return null;
    }
    if (data.assignedToUserId) {
      const [businessAssignee, organizerAssignee] = await Promise.all([
        leadBusinessId ? tx.exhibitorMembership.findFirst({
          where: { userId: data.assignedToUserId, exhibitorBusinessId: leadBusinessId, status: "active", business: { suspended: false } },
          select: { id: true },
        }) : null,
        tx.organizerMembership.findFirst({
          where: { userId: data.assignedToUserId, organizerId: event.organizerId, status: "active", organizer: { suspended: false } },
          select: { id: true },
        }),
      ]);
      if (!businessAssignee && !organizerAssignee) return null;
    }
    const duplicateInTransaction = identityMatches.length
      ? await tx.eventLead.findFirst({
          where: { eventId: data.eventId, exhibitorBusinessId: leadBusinessId ?? null, OR: identityMatches },
          select: { id: true },
        })
      : null;
    if (duplicateInTransaction) return null;

    return tx.eventLead.create({
      data: {
        eventId: data.eventId,
        exhibitorBusinessId: leadBusinessId,
        exhibitionExhibitorId: currentExhibitionParticipationId,
        eventExhibitorParticipationId: currentEventParticipationId,
        stallId: data.stallId,
        visitorUserId: data.visitorUserId,
        registrationId: data.registrationId,
        ticketId: data.ticketId,
        visitorName: data.visitorName,
        visitorEmail: data.visitorEmail,
        visitorPhone: data.visitorPhone,
        companyName: data.companyName,
        source: data.source,
        priority: data.priority,
        notes: data.notes,
        assignedToUserId: data.assignedToUserId,
        capturedByUserId: req.user!.id,
      },
      include: leadInclude,
    });
  });
  if (!lead) return res.status(403).json({ error: "Access changed or lead data is no longer valid. Refresh and try again." });

  await logAudit({ actorUserId: req.user!.id, action: "event_lead.created", entityType: "EventLead", entityId: lead.id, metadata: { eventId: data.eventId, source: data.source } });
  res.status(201).json({ lead });
});

const updateSchema = z.object({
  status: z.enum(["NEW","CONTACTED","INTERESTED","QUALIFIED","NEGOTIATION","CONVERTED","LOST"]).optional(),
  priority: z.enum(["LOW","MEDIUM","HIGH"]).optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
  assignedToUserId: z.string().nullable().optional(),
  companyName: z.string().trim().max(200).nullable().optional(),
  followUpDate: z.coerce.date().nullable().optional(),
});

router.patch("/:id", leadMutationRateLimit, async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const result = await withCurrentLeadManageAccess(req.user!, req.params.id, async (tx, existing) => {
    if (existing.archivedAt || existing.status === "ARCHIVED") return { kind: "archived" as const };
    if (parsed.data.assignedToUserId) {
      const event = await tx.event.findUniqueOrThrow({ where: { id: existing.eventId }, select: { organizerId: true } });
      const [exhibitorAssignee, organizerAssignee] = await Promise.all([
        existing.exhibitorBusinessId ? tx.exhibitorMembership.findFirst({
          where: { userId: parsed.data.assignedToUserId, exhibitorBusinessId: existing.exhibitorBusinessId, status: "active", business: { suspended: false } },
          select: { id: true },
        }) : null,
        tx.organizerMembership.findFirst({
          where: { userId: parsed.data.assignedToUserId, organizerId: event.organizerId, status: "active", organizer: { suspended: false } },
          select: { id: true },
        }),
      ]);
      if (!exhibitorAssignee && !organizerAssignee) return { kind: "invalid_assignee" as const };
    }
    const lead = await tx.eventLead.update({
      where: { id: existing.id },
      data: {
        status: parsed.data.status,
        priority: parsed.data.priority,
        notes: parsed.data.notes === undefined ? undefined : parsed.data.notes,
        assignedToUserId: parsed.data.assignedToUserId === undefined ? undefined : parsed.data.assignedToUserId,
        companyName: parsed.data.companyName === undefined ? undefined : parsed.data.companyName,
      },
      include: leadInclude,
    });
    return { kind: "updated" as const, lead, previousStatus: existing.status };
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Lead not found" });
  if (result.kind === "ok" && result.value.kind === "archived") return res.status(409).json({ error: "Archived leads cannot be updated" });
  if (result.kind === "ok" && result.value.kind === "invalid_assignee") return res.status(400).json({ error: "Assigned user must belong to the event organizer or lead exhibitor business" });
  if (result.kind !== "ok" || result.value.kind !== "updated") return res.status(404).json({ error: "Lead not found" });
  const { lead, previousStatus } = result.value;
  if (parsed.data.status && parsed.data.status !== previousStatus) await logAudit({ actorUserId: req.user!.id, action: "event_lead.status_changed", entityType: "EventLead", entityId: lead.id, metadata: { from: previousStatus, to: parsed.data.status } });
  res.json({ lead });
});

router.delete("/:id", leadMutationRateLimit, async (req, res) => {
  const result = await withCurrentLeadManageAccess(req.user!, req.params.id, async (tx, existing) => {
    if (existing.archivedAt || existing.status === "ARCHIVED") return { kind: "archived" as const };
    const lead = await tx.eventLead.update({
      where: { id: existing.id },
      data: { status: "ARCHIVED", archivedAt: new Date() },
      include: leadInclude,
    });
    return { kind: "archived_now" as const, lead };
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Lead not found" });
  if (result.kind !== "ok" || result.value.kind !== "archived_now") return res.status(409).json({ error: "Lead is already archived" });
  await logAudit({ actorUserId: req.user!.id, action: "event_lead.archived", entityType: "EventLead", entityId: result.value.lead.id });
  res.json({ lead: result.value.lead });
});

const interactionSchema = z.object({ type: z.enum(["NOTE","CALL","EMAIL","WHATSAPP","MEETING","OTHER"]).default("NOTE"), note: z.string().trim().min(1).max(5000) });
router.post("/:id/interactions", leadMutationRateLimit, async (req, res) => {
  const parsed = interactionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const result = await withCurrentLeadManageAccess(req.user!, req.params.id, async (tx, lead) => {
    if (lead.archivedAt || lead.status === "ARCHIVED") return { kind: "archived" as const };
    const interaction = await tx.eventLeadInteraction.create({
      data: { leadId: lead.id, type: parsed.data.type, note: parsed.data.note, createdByUserId: req.user!.id },
      include: { createdByUser: { select: { id: true, fullName: true, email: true } } },
    });
    return { kind: "created" as const, interaction };
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Lead not found" });
  if (result.kind !== "ok" || result.value.kind !== "created") return res.status(409).json({ error: "Archived leads cannot receive interactions" });
  await logAudit({ actorUserId: req.user!.id, action: "event_lead.interaction_added", entityType: "EventLead", entityId: req.params.id, metadata: { type: parsed.data.type } });
  res.status(201).json({ interaction: result.value.interaction });
});

const followUpSchema = z.object({ assignedToUserId: z.string(), dueAt: z.coerce.date(), note: z.string().trim().max(2000).optional() });
router.post("/:id/follow-ups", leadMutationRateLimit, async (req, res) => {
  const parsed = followUpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const result = await withCurrentLeadManageAccess(req.user!, req.params.id, async (tx, lead) => {
    if (lead.archivedAt || lead.status === "ARCHIVED") return { kind: "archived" as const };
    if (!lead.exhibitorBusinessId) return { kind: "invalid_assignee" as const };
    const assigned = await tx.exhibitorMembership.findFirst({
      where: { userId: parsed.data.assignedToUserId, exhibitorBusinessId: lead.exhibitorBusinessId, status: "active", business: { suspended: false } },
      select: { userId: true },
    });
    if (!assigned) return { kind: "invalid_assignee" as const };
    const followUp = await tx.eventLeadFollowUp.create({
      data: { leadId: lead.id, assignedToUserId: parsed.data.assignedToUserId, dueAt: parsed.data.dueAt, note: parsed.data.note },
      include: { assignedToUser: { select: { id: true, fullName: true, email: true } } },
    });
    return { kind: "created" as const, followUp };
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Lead not found" });
  if (result.kind !== "ok" || result.value.kind === "archived") return res.status(409).json({ error: "Archived leads cannot receive follow-ups" });
  if (result.value.kind === "invalid_assignee") return res.status(400).json({ error: "Assigned user must belong to the lead exhibitor business" });
  await logAudit({ actorUserId: req.user!.id, action: "event_lead.follow_up_created", entityType: "EventLead", entityId: req.params.id, metadata: { assignedToUserId: parsed.data.assignedToUserId, dueAt: parsed.data.dueAt.toISOString() } });
  res.status(201).json({ followUp: result.value.followUp });
});

router.patch("/:id/follow-ups/:followUpId", leadMutationRateLimit, async (req, res) => {
  const parsed = z.object({
    status: z.enum(["OPEN","COMPLETED","CANCELLED"]).optional(),
    note: z.string().trim().max(2000).nullable().optional(),
    dueAt: z.coerce.date().optional(),
    assignedToUserId: z.string().min(1).optional(),
  }).refine((value) => Object.keys(value).length > 0, "At least one follow-up field is required").safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const result = await withCurrentLeadManageAccess(req.user!, req.params.id, async (tx, lead) => {
    if (lead.archivedAt || lead.status === "ARCHIVED") return { kind: "archived" as const };
    const existing = await tx.eventLeadFollowUp.findFirst({ where: { id: req.params.followUpId, leadId: lead.id } });
    if (!existing) return { kind: "not_found" as const };
    if (parsed.data.assignedToUserId !== undefined) {
      if (!lead.exhibitorBusinessId) return { kind: "invalid_assignee" as const };
      const assignee = await tx.exhibitorMembership.findFirst({
        where: {
          userId: parsed.data.assignedToUserId,
          exhibitorBusinessId: lead.exhibitorBusinessId,
          status: "active",
          business: { suspended: false },
        },
        select: { userId: true },
      });
      if (!assignee) return { kind: "invalid_assignee" as const };
    }
    const nextStatus = parsed.data.status ?? existing.status;
    const updated = await tx.eventLeadFollowUp.update({
      where: { id: existing.id },
      data: {
        status: parsed.data.status,
        note: parsed.data.note === undefined ? undefined : parsed.data.note,
        dueAt: parsed.data.dueAt,
        assignedToUserId: parsed.data.assignedToUserId,
        completedAt: parsed.data.status === "COMPLETED" ? new Date() : parsed.data.status === "OPEN" ? null : existing.completedAt,
      },
      include: { assignedToUser: { select: { id: true, fullName: true, email: true } } },
    });
    return { kind: "updated" as const, followUp: updated, previousStatus: existing.status, nextStatus };
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Follow-up not found" });
  if (result.kind !== "ok" || result.value.kind === "archived") return res.status(409).json({ error: "Archived leads cannot have follow-ups updated" });
  if (result.value.kind === "not_found") return res.status(404).json({ error: "Follow-up not found" });
  if (result.value.kind === "invalid_assignee") return res.status(400).json({ error: "Assigned user must be an active member of the lead exhibitor business" });
  await logAudit({
    actorUserId: req.user!.id,
    action: "event_lead.follow_up_updated",
    entityType: "EventLead",
    entityId: req.params.id,
    metadata: {
      followUpId: result.value.followUp.id,
      fromStatus: result.value.previousStatus,
      toStatus: result.value.nextStatus,
      dueAt: parsed.data.dueAt?.toISOString(),
      assignedToUserId: parsed.data.assignedToUserId,
    },
  });
  res.json({ followUp: result.value.followUp });
});


export default router;