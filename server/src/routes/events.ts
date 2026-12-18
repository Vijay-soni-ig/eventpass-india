import { notifyScheduleChange } from "../lib/eventScheduleChange";
import { isExhibitionCreationAllowed } from "../lib/platformPolicy";
import { isOrganizerOnboardingIncomplete, ONBOARDING_REQUIRED_RESPONSE } from "../lib/onboarding";
import { Router } from "express";
import { z } from "zod";
import type { EventModule, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { eventMutationRateLimit, uploadRateLimit } from "../middleware/rateLimit";
import { uploadEventCover, fileUrl, handleUpload } from "../middleware/upload";
import { organizerIdsWithPermission } from "../lib/access";
import { dateString, timeString } from "../lib/validation";
import { EVENT_HELD_MESSAGE } from "../lib/eventModeration";
import { EVENT_REVIEW_REQUIRED_MESSAGE, EVENT_REVIEW_SAVE_DRAFT_MESSAGE, requireReviewBeforeLive, reviewAppliesToNewEvent } from "../lib/eventReview";
import { logAudit } from "../lib/audit";
import { EVENT_MODULE_VALUES, validateModuleConfig } from "../lib/eventModules";
import { findVenueScheduleConflicts, venueScheduleConflictMessage } from "../lib/venueScheduleConflicts";
import { httpUrl, httpUrlOrEmpty } from "../lib/httpUrl";
import { eventImageAddress } from "../lib/imageAddress";
import { withLockedEventAccess } from "../lib/lockedEventAccess";
import { genreAfterCategoryChange, InvalidGenreError, resolveGenreId } from "../lib/eventGenre";
import { InvalidEventLanguageError, MAX_EVENT_LANGUAGES, resolveEventLanguageIds } from "../lib/eventLanguageSelection";
import { InvalidEventFormatError, resolveEventFormatId } from "../lib/eventFormatSelection";
import {
  EventCancellationError,
  cancelEvent,
  eventCancellationErrorStatus,
  getEventCancellationStatus,
  kickEventCancellation,
  previewEventCancellation,
  retryFailedCancellationRefunds,
} from "../lib/eventCancellation";
import {
  EntitlementError,
  assertCanCreateStandaloneEvent,
  lockOrganizerForEntitlement,
  logEntitlementBlocked,
  sendEntitlementError,
} from "../lib/entitlementService";

const router = Router();

// ETX-EVENT-001C — genuinely independent, non-Exhibition Events only.
// Organizer-scoped throughout: no bootstrap exemption (unlike
// POST /api/exhibitions) — a caller must already have an organizer
// membership with event:create before creating anything here. See
// docs/product/UNIVERSAL_EVENT_FOUNDATION.md and the ETX-EVENT-001C impact
// report for why EXHIBITION-typed Events are never created through this
// router.
router.use(requireAuth, requireOrganizerAccess);

const EVENT_TYPE_VALUES = ["EXHIBITION", "CONFERENCE", "WORKSHOP", "SEMINAR", "CONCERT", "FESTIVAL", "SPORTS", "COMMUNITY", "OTHER"] as const;
const EVENT_STATUS_VALUES = ["DRAFT", "PUBLISHED", "PAUSED", "COMPLETED", "CANCELLED"] as const;
const SORT_VALUES = ["createdAt_desc", "createdAt_asc", "startDate_asc", "startDate_desc", "title_asc", "title_desc"] as const;

const SORT_TO_ORDER_BY: Record<(typeof SORT_VALUES)[number], { [key: string]: "asc" | "desc" }> = {
  createdAt_desc: { createdAt: "desc" },
  createdAt_asc: { createdAt: "asc" },
  startDate_asc: { startDate: "asc" },
  startDate_desc: { startDate: "desc" },
  title_asc: { title: "asc" },
  title_desc: { title: "desc" },
};

// Fields mirrored from a linked Exhibition (see lib/eventMapping.ts). Once an
// Event is linked, PATCH must never become a second, uncontrolled write path
// for these — the Exhibition endpoint is the source of truth for all of them.
const MIRRORED_FIELD_KEYS = [
  "title", "description", "categoryId", "category", "status", "visibility",
  "startDate", "endDate", "venue", "city",
  "coverImageUrl", "refundPolicy", "terms",
] as const;

const LIST_PAGE_SIZE_MAX = 100;

class EventPublishReadinessError extends Error {
  constructor(public missing: string[]) {
    super(`Cannot publish — missing: ${missing.join(", ")}`);
  }
}

function assertEventPublishReady(fields: {
  title: string;
  startDate: Date | null;
  endDate: Date | null;
  venue: string | null;
  city: string | null;
  /** Online events need no venue or city; in-person and hybrid ones do. */
  attendanceMode?: "IN_PERSON" | "ONLINE" | "HYBRID";
}): void {
  const missing: string[] = [];
  if (!fields.title.trim()) missing.push("event title");
  if (!fields.startDate) missing.push("start date");
  if (!fields.endDate) missing.push("end date");
  if (fields.attendanceMode !== "ONLINE") {
    if (!fields.venue?.trim()) missing.push("venue");
    if (!fields.city?.trim()) missing.push("city");
  }
  if (missing.length > 0) throw new EventPublishReadinessError(missing);
}

function sendEventPublishReadinessError(res: import("express").Response, err: EventPublishReadinessError) {
  return res.status(400).json({ error: err.message, missing: err.missing });
}

async function validateVenueForOrganizer(
  tx: PrismaClient | Prisma.TransactionClient,
  organizerId: string,
  venueId: string | null | undefined,
): Promise<string | null | undefined> {
  if (venueId === undefined) return undefined;
  if (venueId === null) return null;
  const venue = await tx.venue.findFirst({
    where: { id: venueId, organizerId, status: "active", archivedAt: null },
    select: { id: true },
  });
  if (!venue) throw new Error("venueId must reference an active Venue owned by this organizer");
  return venue.id;
}
const LIST_PAGE_SIZE_DEFAULT = 20;

const listQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  organizerId: z.string().optional(),
  eventType: z.enum(EVENT_TYPE_VALUES).optional(),
  excludeExhibitions: z.enum(["true", "false", "1", "0"]).transform((value) => value === "true" || value === "1").optional(),
  status: z.enum(EVENT_STATUS_VALUES).optional(),
  visibility: z.enum(["public", "private"]).optional(),
  categoryId: z.string().optional(),
  city: z.string().trim().max(100).optional(),
  dateFrom: dateString.optional(),
  dateTo: dateString.optional(),
  // NOT z.coerce.boolean(): Boolean("false") === true, so the UI's default `archived=false`
  // was read as "archived only" and the organizer events list hid every active event.
  archived: z.enum(["true", "false", "1", "0"]).transform((value) => value === "true" || value === "1").optional(),
  sort: z.enum(SORT_VALUES).default("createdAt_desc"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE_MAX).default(LIST_PAGE_SIZE_DEFAULT),
}).superRefine((query, ctx) => {
  if (query.dateFrom && query.dateTo && Date.parse(query.dateTo) < Date.parse(query.dateFrom)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dateTo"], message: "dateTo cannot be before dateFrom" });
  }
});

// A cover image is uploaded before the event exists (Create Event) or while it is edited, so the upload is not tied
// to an event row: it stores the file and returns its URL, which the form then saves as coverImageUrl.
// Anyone who may create or edit events may upload one; the file is public like the exhibition covers.
async function requireEventCoverUploadAccess(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) {
  try {
    const [creators, editors] = await Promise.all([
      organizerIdsWithPermission(req.user!, "event:create"),
      organizerIdsWithPermission(req.user!, "event:update"),
    ]);
    if (creators.length === 0 && editors.length === 0) return res.status(403).json({ error: "You do not have permission to upload an event cover" });
    return next();
  } catch (error) {
    return next(error);
  }
}

router.post("/cover", requireEventCoverUploadAccess, uploadRateLimit, handleUpload(uploadEventCover, "cover"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  return res.status(201).json({ url: fileUrl(req, "event-covers", req.file.filename) });
});

router.get("/", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, organizerId, eventType, excludeExhibitions, status, visibility, categoryId, city, dateFrom, dateTo, archived, sort, page, limit } = parsed.data;

  const permittedOrganizerIds = await organizerIdsWithPermission(req.user!, "event:view");
  if (permittedOrganizerIds.length === 0) {
    return res.json({ events: [], total: 0, page, pageSize: limit });
  }

  // A caller can never escape their permitted organizer scope by supplying
  // an organizerId query param: if it isn't one they're permitted to see,
  // the effective filter becomes "no organizer", i.e. zero results — never
  // an error that would confirm or deny whether that organizerId exists.
  const effectiveOrganizerIds = organizerId
    ? (permittedOrganizerIds.includes(organizerId) ? [organizerId] : [])
    : permittedOrganizerIds;

  const where = {
    organizerId: { in: effectiveOrganizerIds },
    ...(eventType ? { eventType } : {}),
    ...(excludeExhibitions ? { AND: [{ eventType: { not: "EXHIBITION" as const }, exhibition: { is: null } }] } : {}),
    ...(status ? { status } : {}),
    ...(visibility ? { visibility } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(city ? { city: { contains: city, mode: "insensitive" as const } } : {}),
    ...(search ? { title: { contains: search, mode: "insensitive" as const } } : {}),
    ...(dateFrom ? { startDate: { gte: new Date(dateFrom) } } : {}),
    ...(dateTo ? { endDate: { lte: new Date(dateTo) } } : {}),
    archivedAt: archived ? { not: null } : null,
  };

  const [events, total] = await Promise.all([
    prisma.event.findMany({
      where,
      include: { category: true, exhibition: { select: { id: true } }, moduleEnablements: { select: { id: true, moduleType: true, enabled: true } }, physicalVenue: { select: { id: true, name: true, city: true } } },
      orderBy: SORT_TO_ORDER_BY[sort],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.event.count({ where }),
  ]);

  res.json({ events, total, page, pageSize: limit });
});

async function loadAuthorizedEvent(eventId: string, req: import("express").Request, permission: "event:view" | "event:update" | "event:delete") {
  const permittedOrganizerIds = await organizerIdsWithPermission(req.user!, permission);
  if (permittedOrganizerIds.length === 0) return null;
  // Never authorize an Event solely by id — always intersected with the
  // caller's permitted organizer set, exactly like every existing
  // Exhibition route's loadWithPermission (routes/exhibitions.ts).
  return prisma.event.findFirst({
    where: { id: eventId, organizerId: { in: permittedOrganizerIds } },
    include: { category: true, languages: { select: { id: true, name: true } }, format: { select: { id: true, name: true } }, moduleEnablements: true, physicalVenue: { select: { id: true, name: true, city: true } }, exhibition: { select: { id: true } } },
  });
}

router.get("/:id", async (req, res) => {
  const event = await loadAuthorizedEvent(req.params.id, req, "event:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  res.json({ event });
});

// Counts an organizer needs before a lifecycle change (cancel, pause, complete) and for the
// event hub's KPI tiles. Money is only returned to members with payment:view, exactly like
// organizerEventAnalytics: event visibility is not financial visibility.
router.get("/:id/summary", async (req, res) => {
  const event = await loadAuthorizedEvent(req.params.id, req, "event:view");
  if (!event) return res.status(404).json({ error: "Event not found" });

  const paymentViewOrganizerIds = await organizerIdsWithPermission(req.user!, "payment:view");
  const canSeeFinancials = paymentViewOrganizerIds.includes(event.organizerId);
  const exhibitionId = event.exhibition?.id ?? null;

  const [ticketCounts, registrationCounts, checkIns, paidOrders, gross, refunded, stallBookings, exhibitionTickets, exhibitionTicketRefunds, exhibitionCheckIns] = await Promise.all([
    prisma.eventTicket.groupBy({ by: ["status"], where: { eventId: event.id }, _count: { _all: true } }),
    prisma.eventRegistration.groupBy({ by: ["status"], where: { eventId: event.id }, _count: { _all: true } }),
    prisma.eventTicketCheckIn.count({ where: { eventId: event.id } }),
    prisma.eventTicketOrder.count({ where: { eventId: event.id, status: "PAID" } }),
    canSeeFinancials
      ? prisma.eventTicketOrder.aggregate({ where: { eventId: event.id, status: { in: ["PAID", "REFUNDED"] } }, _sum: { totalAmount: true } })
      : null,
    canSeeFinancials
      ? prisma.payment.aggregate({ where: { eventTicketOrder: { is: { eventId: event.id } } }, _sum: { refundedAmount: true } })
      : null,
    exhibitionId
      ? prisma.stallBooking.count({ where: { exhibitionId, paymentStatus: { in: ["paid", "partially_refunded"] } } })
      : 0,
    exhibitionId
      ? prisma.ticketBooking.aggregate({ where: { exhibitionId, paymentStatus: { in: ["paid", "partially_refunded"] } }, _sum: { quantity: true, amountPaid: true } })
      : null,
    // Tickets sold through the exhibition's own checkout have no EventTicketOrder,
    // so their refunds live on the booking's payment.
    canSeeFinancials && exhibitionId
      ? prisma.payment.aggregate({ where: { ticketBooking: { is: { exhibitionId } } }, _sum: { refundedAmount: true } })
      : null,
    exhibitionId ? prisma.ticketBooking.count({ where: { exhibitionId, checkInStatus: true } }) : 0,
  ]);

  const tickets = { active: 0, used: 0, cancelled: 0, refunded: 0 };
  for (const row of ticketCounts) {
    const key = row.status.toLowerCase() as keyof typeof tickets;
    if (key in tickets) tickets[key] += row._count._all;
  }
  const registrations = { confirmed: 0, pending: 0, cancelled: 0 };
  for (const row of registrationCounts) {
    const key = row.status.toLowerCase() as keyof typeof registrations;
    if (key in registrations) registrations[key] += row._count._all;
  }
  // Visitor tickets bought through the exhibition checkout count too, so the
  // hub agrees with the organizer's payments screen.
  const grossPaid = gross ? Number(gross._sum.totalAmount ?? 0) + Number(exhibitionTickets?._sum.amountPaid ?? 0) : null;
  const refundedAmount = refunded ? Number(refunded._sum.refundedAmount ?? 0) + Number(exhibitionTicketRefunds?._sum.refundedAmount ?? 0) : null;

  res.json({
    summary: {
      tickets: { ...tickets, sold: tickets.active + tickets.used },
      registrations,
      checkIns: checkIns + exhibitionCheckIns,
      paidOrders,
      money: canSeeFinancials
        ? { grossPaid, refundedAmount, net: (grossPaid ?? 0) - (refundedAmount ?? 0) }
        : null,
      exhibition: exhibitionId
        ? { confirmedStallBookings: stallBookings, paidVisitorTickets: exhibitionTickets?._sum.quantity ?? 0 }
        : null,
    },
  });
});

/** A join link must be https, and blank clears it. */
const onlineJoinUrlField = httpUrlOrEmpty(500)
  .refine((value) => value === "" || value.startsWith("https://"), "The join link must start with https://")
  .transform((value) => (value === "" ? null : value));

const createEventSchema = z.object({
  eventType: z.enum(EVENT_TYPE_VALUES),
  title: z.string().min(1),
  description: z.string().optional(),
  category: z.string().optional(),
  categoryId: z.string().optional(),
  // Optional genre: an active sub-category of the chosen category.
  genreId: z.string().nullable().optional(),
  // Languages the event is held in (platform-managed list).
  languageIds: z.array(z.string().min(1)).max(MAX_EVENT_LANGUAGES).optional(),
  // Where it happens (default in person) and its session style (platform-managed list).
  attendanceMode: z.enum(["IN_PERSON", "ONLINE", "HYBRID"]).optional(),
  // Where ticket holders join an online or hybrid event; kept off the public page.
  onlineJoinUrl: onlineJoinUrlField.optional(),
  formatId: z.string().nullable().optional(),
  status: z.enum(EVENT_STATUS_VALUES).default("DRAFT"),
  visibility: z.enum(["public", "private"]).default("public"),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  startTime: timeString.nullable().optional(),
  endTime: timeString.nullable().optional(),
  timezone: z.string().optional(),
  venueId: z.string().uuid().nullable().optional(),
  venue: z.string().optional(),
  city: z.string().optional(),
  coverImageUrl: z.string().optional(),
  seoTitle: z.string().trim().max(70).optional(),
  seoDescription: z.string().trim().max(160).optional(),
  seoImageUrl: eventImageAddress.optional().or(z.literal("")),
  refundPolicy: z.string().optional(),
  terms: z.string().optional(),
  ticketProcessingFeePaidBy: z.enum(["organizer", "buyer"]).optional(),
  stallProcessingFeePaidBy: z.enum(["organizer", "buyer"]).optional(),
  modules: z.array(z.enum(EVENT_MODULE_VALUES)).optional().refine((values) => values === undefined || new Set(values).size === values.length, { message: "modules must not contain duplicates" }),
});

class InvalidDateOrderError extends Error {
  constructor() {
    super("End date cannot be before start date");
  }
}

class InvalidTimeOrderError extends InvalidDateOrderError {
  constructor() {
    super();
    this.message = "End time must be after the start time";
  }
}

const ALLOWED_EVENT_STATUS_TRANSITIONS: Record<(typeof EVENT_STATUS_VALUES)[number], readonly (typeof EVENT_STATUS_VALUES)[number][]> = {
  DRAFT: ["DRAFT"],
  PUBLISHED: ["PUBLISHED", "PAUSED", "COMPLETED", "CANCELLED"],
  PAUSED: ["PAUSED", "PUBLISHED", "CANCELLED"],
  COMPLETED: ["COMPLETED"],
  CANCELLED: ["CANCELLED"],
};

function assertValidEventStatusTransition(
  current: (typeof EVENT_STATUS_VALUES)[number],
  next: (typeof EVENT_STATUS_VALUES)[number],
): void {
  if (current === next) return;
  if (!ALLOWED_EVENT_STATUS_TRANSITIONS[current].includes(next)) {
    throw new Error(`Invalid Event status transition: ${current} → ${next}`);
  }
}

function assertValidDateOrder(
  startDate: Date | null,
  endDate: Date | null,
  startTime?: string | null,
  endTime?: string | null,
): void {
  if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
    throw new InvalidDateOrderError();
  }
  // Same-day event: the end time must be after the start time ("HH:mm" compares lexically).
  if (startDate && endDate && startDate.getTime() === endDate.getTime() && startTime && endTime && endTime <= startTime) {
    throw new InvalidTimeOrderError();
  }
}

async function resolveCanonicalCategoryId(
  tx: PrismaClient | Prisma.TransactionClient,
  categoryId: string | undefined,
  categoryName: string | undefined,
): Promise<string | null> {
  if (categoryId !== undefined) {
    if (categoryId === "") return null;
    // Genres are sub-categories: an event's category is always a top-level one.
    const category = await tx.eventCategory.findFirst({
      where: { id: categoryId, active: true, parentCategoryId: null },
      select: { id: true },
    });
    if (!category) throw new Error("categoryId must reference an active Event Category");
    return category.id;
  }

  if (categoryName !== undefined) {
    const normalized = categoryName.trim();
    if (!normalized) return null;
    const category = await tx.eventCategory.findFirst({
      where: {
        active: true,
        parentCategoryId: null,
        OR: [
          { slug: normalized.toLowerCase() },
          { name: { equals: normalized, mode: "insensitive" } },
        ],
      },
      select: { id: true },
    });
    if (!category) throw new Error("category must match an existing active Event Category");
    return category.id;
  }

  return null;
}

router.post("/", eventMutationRateLimit, async (req, res) => {
  const parsed = createEventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  // The platform's "new events" switch covers every kind of event, not only exhibitions.
  if (!(await isExhibitionCreationAllowed())) {
    return res.status(403).json({ error: "New event creation is temporarily disabled." });
  }
  const { eventType, category, categoryId, genreId, languageIds, attendanceMode, formatId, modules, startDate, endDate, venueId: requestedVenueId, ...rest } = parsed.data;
  // An online event has no venue.
  const venueId = attendanceMode === "ONLINE" ? null : requestedVenueId;
  if (await isOrganizerOnboardingIncomplete(req.user!)) return res.status(403).json(ONBOARDING_REQUIRED_RESPONSE);

  // ETX-EVENT-001C's critical architecture rule: POST /api/exhibitions
  // remains the only creation path for eventType EXHIBITION — it carries
  // entitlement checks, publish-readiness validation, nested ticket
  // type/stall creation, and audit/notification behavior this route
  // deliberately does not (and must not) reimplement.
  if (eventType === "EXHIBITION") {
    return res.status(400).json({
      error: "Cannot create an EXHIBITION-typed Event directly. Use POST /api/exhibitions instead — its paired Event is created automatically.",
    });
  }

  // Apply the same module compatibility rules during creation as the module
  // update endpoint. Otherwise POST /api/events could bypass the guards in
  // PUT /api/events/:id/modules/:moduleType by writing enablements directly.
  if (modules?.includes("EXHIBITION")) {
    return res.status(400).json({
      error: "The EXHIBITION module is only available through POST /api/exhibitions",
    });
  }
  const unsupportedStandaloneModules = new Set<EventModule>([
    "STALL_BOOKING",
  ]);
  const unsupportedModules = (modules ?? []).filter((moduleType) => unsupportedStandaloneModules.has(moduleType));
  if (unsupportedModules.length > 0) {
    return res.status(400).json({
      error: `These modules are not yet supported for standalone Universal Events: ${unsupportedModules.join(", ")}`,
      unsupportedModules,
    });
  }

  const resolvedStartDate = startDate ? new Date(startDate) : null;
  const resolvedEndDate = endDate ? new Date(endDate) : null;
  try {
    assertValidDateOrder(resolvedStartDate, resolvedEndDate, rest.startTime, rest.endTime);
  } catch (err) {
    if (err instanceof InvalidDateOrderError) return res.status(400).json({ error: err.message });
    throw err;
  }

  // No first-organizer bootstrap exemption here, deliberately: unlike
  // POST /api/exhibitions, a caller must already belong to an organizer
  // with event:create — see this file's top-of-file note.
  const creatableOrganizerIds = await organizerIdsWithPermission(req.user!, "event:create");
  if (creatableOrganizerIds.length === 0) {
    return res.status(403).json({ error: "You do not have permission to create events" });
  }
  const organizerId = creatableOrganizerIds[0];

  // Keep compatibility with existing clients that create an immediately
  // published Event, but apply the same server-authoritative readiness and
  // venue-conflict validation as POST /api/events/:id/publish.
  if (rest.status === "PUBLISHED") {
    if (await reviewAppliesToNewEvent(organizerId)) {
      return res.status(409).json({ error: EVENT_REVIEW_SAVE_DRAFT_MESSAGE, code: "EVENT_REVIEW_REQUIRED" });
    }
    try {
      assertEventPublishReady({
        title: rest.title,
        startDate: resolvedStartDate,
        endDate: resolvedEndDate,
        venue: rest.venue ?? null,
        city: rest.city ?? null,
        attendanceMode,
      });
      const resolvedVenueId = await validateVenueForOrganizer(prisma, organizerId, venueId);
      const conflicts = await findVenueScheduleConflicts(prisma, resolvedVenueId ?? null, resolvedStartDate, resolvedEndDate);
      if (conflicts.length > 0) {
        return res.status(409).json({
          error: venueScheduleConflictMessage(conflicts),
          conflicts: conflicts.map((conflict) => ({
            kind: conflict.kind,
            id: conflict.id,
            name: conflict.name,
            startsAt: conflict.startsAt,
            endsAt: conflict.endsAt,
          })),
        });
      }
    } catch (err) {
      if (err instanceof EventPublishReadinessError) return sendEventPublishReadinessError(res, err);
      if (err instanceof Error && err.message === "venueId must reference an active Venue owned by this organizer") {
        return res.status(400).json({ error: err.message });
      }
      throw err;
    }
  }

  if (categoryId && !categoryId.trim()) return res.status(400).json({ error: "categoryId must not be empty" });

  let resolvedCategoryId: string | null = null;
  let event;
  try {
    event = await prisma.$transaction(async (tx) => {
      const resolvedVenueId = await validateVenueForOrganizer(tx, organizerId, venueId);
      // Plan limits apply to standalone Universal Events too, not only to
      // Exhibitions; same lock + re-count pattern as POST /api/exhibitions.
      await lockOrganizerForEntitlement(tx, organizerId);
      await assertCanCreateStandaloneEvent(tx, organizerId);
      resolvedCategoryId = await resolveCanonicalCategoryId(tx, categoryId, category);
      const resolvedGenreId = await resolveGenreId(tx, genreId, resolvedCategoryId);
      const resolvedLanguageIds = await resolveEventLanguageIds(tx, languageIds);
      const resolvedFormatId = await resolveEventFormatId(tx, formatId);
      const created = await tx.event.create({
      data: {
        ...rest,
        eventType,
        organizerId,
        ownerId: req.user!.id,
        categoryId: resolvedCategoryId,
        genreId: resolvedGenreId ?? null,
        attendanceMode: attendanceMode ?? "IN_PERSON",
        onlineJoinUrl: (attendanceMode ?? "IN_PERSON") === "IN_PERSON" ? null : rest.onlineJoinUrl ?? null,
        formatId: resolvedFormatId ?? null,
        ...(resolvedLanguageIds?.length ? { languages: { connect: resolvedLanguageIds.map((id) => ({ id })) } } : {}),
        venueId: resolvedVenueId ?? null,
        startDate: resolvedStartDate,
        endDate: resolvedEndDate,
      },
    });
    // Universal Event defaults must contain only capabilities that are
    // meaningful across event types. Exhibition-specific capabilities are
    // opt-in through the module configuration UI/API and must never appear
    // merely because an organizer created a non-Exhibition Event.
    const defaultModules: EventModule[] = [
      "REGISTRATION",
      "TICKETING",
      "ANALYTICS",
    ];
    const moduleTypes = modules === undefined ? defaultModules : modules;
    if (moduleTypes.length > 0) {
      await tx.eventModuleEnablement.createMany({
        data: moduleTypes.map((moduleType) => ({ eventId: created.id, moduleType })),
      });
    }
      return tx.event.findUniqueOrThrow({ where: { id: created.id }, include: { category: true, languages: { select: { id: true, name: true } }, format: { select: { id: true, name: true } }, moduleEnablements: true, physicalVenue: { select: { id: true, name: true, city: true } } } });
    });
  } catch (err) {
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(organizerId, req.user!.id, err);
      return sendEntitlementError(res, err);
    }
    if (err instanceof InvalidGenreError || err instanceof InvalidEventLanguageError || err instanceof InvalidEventFormatError) return res.status(400).json({ error: err.message });
    if (err instanceof Error && (err.message.includes("active Event Category") || err.message.includes("venueId must reference"))) {
      return res.status(400).json({ error: err.message });
    }
    throw err;
  }

  await logAudit({
    actorUserId: req.user!.id,
    action: "event.created",
    entityType: "Event",
    entityId: event.id,
    metadata: { organizerId, title: event.title, eventType: event.eventType, status: event.status },
  });

  res.status(201).json({ event });
});

/**
 * Copy a standalone event as the starting point of its next edition. The copy is always a DRAFT in the same
 * organizer, with dates and ticket sale windows cleared (they belong to the old edition), no slug, and every
 * ticket type's sold/held numbers back at zero (those live in tickets, orders and reservations, none of which are
 * copied). Not copied: registrations, orders, tickets, promo codes, participants, sponsors, speakers, sessions,
 * leads, analytics. Exhibitions have their own duplicate endpoint (POST /api/exhibitions/:id/duplicate).
 */
router.post("/:id/duplicate", eventMutationRateLimit, async (req, res) => {
  if (!(await isExhibitionCreationAllowed())) {
    return res.status(403).json({ error: "New event creation is temporarily disabled." });
  }
  if (await isOrganizerOnboardingIncomplete(req.user!)) return res.status(403).json(ONBOARDING_REQUIRED_RESPONSE);
  const creatableOrganizerIds = await organizerIdsWithPermission(req.user!, "event:create");
  const source = creatableOrganizerIds.length
    ? await prisma.event.findFirst({
        where: { id: req.params.id, organizerId: { in: creatableOrganizerIds }, archivedAt: null },
        include: {
          languages: { select: { id: true } },
          moduleEnablements: { select: { moduleType: true } },
          ticketTypes: { where: { status: { not: "ARCHIVED" } }, orderBy: { sortOrder: "asc" } },
          exhibition: { select: { id: true } },
        },
      })
    : null;
  if (!source) return res.status(404).json({ error: "Event not found" });
  if (source.eventType === "EXHIBITION" || source.exhibition) {
    return res.status(400).json({ error: "This event is an exhibition. Use the exhibition duplicate instead." });
  }

  try {
    const copy = await prisma.$transaction(async (tx) => {
      await lockOrganizerForEntitlement(tx, source.organizerId);
      await assertCanCreateStandaloneEvent(tx, source.organizerId);
      // The venue may have been archived since; keep it only while it is still usable by this organizer.
      let venueId: string | null = null;
      if (source.venueId) {
        try { venueId = (await validateVenueForOrganizer(tx, source.organizerId, source.venueId)) ?? null; } catch { venueId = null; }
      }
      const created = await tx.event.create({
        data: {
          organizerId: source.organizerId,
          ownerId: req.user!.id,
          title: `${source.title} (copy)`.slice(0, 200),
          description: source.description,
          eventType: source.eventType,
          categoryId: source.categoryId,
          genreId: source.genreId,
          formatId: source.formatId,
          attendanceMode: source.attendanceMode,
          ...(source.languages.length ? { languages: { connect: source.languages.map((l) => ({ id: l.id })) } } : {}),
          status: "DRAFT",
          visibility: source.visibility,
          startTime: source.startTime,
          endTime: source.endTime,
          timezone: source.timezone,
          venueId,
          venue: source.venue,
          city: source.city,
          coverImageUrl: source.coverImageUrl,
          seoTitle: source.seoTitle,
          seoDescription: source.seoDescription,
          seoImageUrl: source.seoImageUrl,
          refundPolicy: source.refundPolicy,
          terms: source.terms,
          ticketProcessingFeePaidBy: source.ticketProcessingFeePaidBy,
          stallProcessingFeePaidBy: source.stallProcessingFeePaidBy,
        },
      });
      if (source.moduleEnablements.length > 0) {
        await tx.eventModuleEnablement.createMany({
          data: source.moduleEnablements.map(({ moduleType }) => ({ eventId: created.id, moduleType })),
        });
      }
      if (source.ticketTypes.length > 0) {
        await tx.eventTicketType.createMany({
          data: source.ticketTypes.map((t) => ({
            eventId: created.id,
            name: t.name,
            description: t.description,
            price: t.price,
            currency: t.currency,
            capacity: t.capacity,
            maxPerOrder: t.maxPerOrder,
            maxPerAttendee: t.maxPerAttendee,
            status: t.status,
            sortOrder: t.sortOrder,
          })),
        });
      }
      return tx.event.findUniqueOrThrow({ where: { id: created.id }, include: { category: true, moduleEnablements: true, ticketTypes: true } });
    });
    await logAudit({
      actorUserId: req.user!.id,
      action: "event.duplicated",
      entityType: "Event",
      entityId: copy.id,
      metadata: { organizerId: source.organizerId, sourceEventId: source.id, ticketTypes: copy.ticketTypes.length },
    });
    res.status(201).json({ event: copy });
  } catch (err) {
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(source.organizerId, req.user!.id, err);
      return sendEntitlementError(res, err);
    }
    throw err;
  }
});

const updateEventSchema = z
  .object({
    title: z.string().min(1),
    description: z.string().optional(),
    category: z.string(),
    categoryId: z.string().nullable(),
    // Not mirrored from a linked Exhibition, so it is editable on linked Events too.
    genreId: z.string().nullable(),
    // Replaces the event's languages. Not mirrored from a linked Exhibition.
    languageIds: z.array(z.string().min(1)).max(MAX_EVENT_LANGUAGES),
    // Not mirrored from a linked Exhibition.
    attendanceMode: z.enum(["IN_PERSON", "ONLINE", "HYBRID"]),
    onlineJoinUrl: onlineJoinUrlField,
    formatId: z.string().nullable(),
    status: z.enum(EVENT_STATUS_VALUES),
    visibility: z.enum(["public", "private"]),
    // null clears the date — only allowed while the Event is still a draft (checked in the handler).
    startDate: dateString.nullable(),
    endDate: dateString.nullable(),
    startTime: timeString.nullable().optional(),
    endTime: timeString.nullable().optional(),
    timezone: z.string(),
    venueId: z.string().uuid().nullable(),
    venue: z.string(),
    city: z.string(),
    coverImageUrl: z.string(),
    seoTitle: z.string().trim().max(70),
    seoDescription: z.string().trim().max(160),
    seoImageUrl: eventImageAddress.or(z.literal("")),
    refundPolicy: z.string(),
    // Not mirrored from Exhibition, so it is editable on linked Events too. null removes the cutoff.
    refundCutoffHours: z.number().int().min(0).max(720).nullable(),
    terms: z.string(),
    // Who pays the payment processing fee on NEW orders, separately for
    // visitor tickets and exhibitor stalls. Not mirrored from Exhibition, so
    // it is editable on linked Events too.
    ticketProcessingFeePaidBy: z.enum(["organizer", "buyer"]),
    stallProcessingFeePaidBy: z.enum(["organizer", "buyer"]),
    slug: z.string().nullable(),
  })
  .partial();

router.patch("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:update");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  if (existing.archivedAt) return res.status(409).json({ error: "This event is archived. Restore it before making changes." });

  const parsed = updateEventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  // Publishing is a lifecycle transition, not a generic field edit. Keep the
  // server-authoritative readiness checks in POST /:id/publish so clients
  // cannot bypass them by PATCHing status directly to PUBLISHED.
  // An already published Event may resend its own status (the edit form always does); only a change to PUBLISHED is refused.
  if (parsed.data.status === "PUBLISHED" && existing.status !== "PUBLISHED") {
    return res.status(409).json({
      error: "Use POST /api/events/:id/publish to publish an Event. Publishing requires server-side readiness validation.",
    });
  }
  // Cancelling refunds every paid order and notifies attendees, so it always goes
  // through the cancel flow (lib/eventCancellation.ts), never a bare status write.
  if (parsed.data.status === "CANCELLED" && existing.status !== "CANCELLED") {
    const otherKeys = Object.keys(req.body ?? {}).filter((key) => key !== "status");
    if (otherKeys.length > 0) {
      return res.status(400).json({ error: "Cancel an event on its own, without other changes. Use POST /api/events/:id/cancel." });
    }
    // 200 rather than 202 keeps PATCH's contract for existing clients; the
    // refunds still run in the background either way.
    return runCancel(req, res, existing.id, undefined, 200);
  }
  if (parsed.data.status !== undefined && parsed.data.status !== existing.status) {
    try {
      assertValidEventStatusTransition(existing.status, parsed.data.status);
    } catch (err) {
      return res.status(409).json({ error: err instanceof Error ? err.message : "Invalid Event status transition" });
    }
  }

  // ETX-EVENT-001C: for an Event linked to an Exhibition, this route must
  // never become a second, uncontrolled write path for the fields the
  // Exhibition endpoint already owns — reject outright rather than
  // silently accepting a write that a later Exhibition update would just
  // overwrite again (the exact dual-source-of-truth risk this migration
  // is designed to avoid).
  if (existing.exhibition) {
    const attemptedMirroredKeys = Object.keys(req.body ?? {}).filter((key) => (MIRRORED_FIELD_KEYS as readonly string[]).includes(key));
    if (attemptedMirroredKeys.length > 0) {
      return res.status(400).json({
        error: `This Event is linked to an Exhibition. Update these fields via PUT /api/exhibitions/:id instead: ${attemptedMirroredKeys.join(", ")}`,
        mirroredFields: attemptedMirroredKeys,
      });
    }
  }

  const { category, categoryId, genreId, languageIds, attendanceMode, formatId, startDate, endDate, venueId: requestedVenueId, ...rest } = parsed.data;
  // An online event has no venue.
  const venueId = attendanceMode === "ONLINE" ? null : requestedVenueId;
  if ((startDate === null || endDate === null) && existing.status !== "DRAFT") {
    return res.status(400).json({ error: "Event dates can only be cleared while the event is a draft." });
  }
  // undefined = leave unchanged, null = clear (drafts only), string = set.
  const resolvedStartDate = startDate === null ? null : startDate ? new Date(startDate) : undefined;
  const resolvedEndDate = endDate === null ? null : endDate ? new Date(endDate) : undefined;
  const finalStartDate = resolvedStartDate === undefined ? existing.startDate : resolvedStartDate;
  const finalEndDate = resolvedEndDate === undefined ? existing.endDate : resolvedEndDate;
  try {
    assertValidDateOrder(
      finalStartDate,
      finalEndDate,
      rest.startTime === undefined ? existing.startTime : rest.startTime,
      rest.endTime === undefined ? existing.endTime : rest.endTime,
    );
  } catch (err) {
    if (err instanceof InvalidDateOrderError) return res.status(400).json({ error: err.message });
    throw err;
  }

  let resolvedCategoryId: string | null | undefined = undefined;
  if (categoryId !== undefined || category !== undefined) {
    try {
      resolvedCategoryId = await resolveCanonicalCategoryId(prisma, categoryId ?? undefined, category);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : "Invalid Event Category" });
    }
  }

  // A genre must sit under the category the event ends up with. Changing the category without
  // naming a genre drops a genre that belonged to the old category.
  const finalCategoryId = resolvedCategoryId === undefined ? existing.categoryId : resolvedCategoryId;
  let genreUpdate: { genreId?: string | null } = {};
  try {
    const resolvedGenreId = await resolveGenreId(prisma, genreId, finalCategoryId);
    if (resolvedGenreId !== undefined) genreUpdate = { genreId: resolvedGenreId };
    else if (resolvedCategoryId !== undefined) genreUpdate = await genreAfterCategoryChange(prisma, existing.id, finalCategoryId);
  } catch (err) {
    if (err instanceof InvalidGenreError) return res.status(400).json({ error: err.message });
    throw err;
  }
  let languageUpdate: { languages?: { set: Array<{ id: string }> } } = {};
  try {
    const resolvedLanguageIds = await resolveEventLanguageIds(prisma, languageIds, existing.id);
    if (resolvedLanguageIds !== undefined) languageUpdate = { languages: { set: resolvedLanguageIds.map((id) => ({ id })) } };
  } catch (err) {
    if (err instanceof InvalidEventLanguageError) return res.status(400).json({ error: err.message });
    throw err;
  }
  let formatUpdate: { formatId?: string | null } = {};
  try {
    const resolvedFormatId = await resolveEventFormatId(prisma, formatId, existing.id);
    if (resolvedFormatId !== undefined) formatUpdate = { formatId: resolvedFormatId };
  } catch (err) {
    if (err instanceof InvalidEventFormatError) return res.status(400).json({ error: err.message });
    throw err;
  }

  let event;
  try {
    event = await prisma.$transaction(async (tx) => {
      const resolvedVenueId = await validateVenueForOrganizer(tx, existing.organizerId, venueId);
      return tx.event.update({
      where: { id: existing.id },
      data: {
        ...rest,
        ...(resolvedCategoryId !== undefined ? { categoryId: resolvedCategoryId } : {}),
        ...genreUpdate,
        ...languageUpdate,
        ...formatUpdate,
        ...(attendanceMode !== undefined ? { attendanceMode } : {}),
        // An in-person event has no join link.
        ...((attendanceMode ?? existing.attendanceMode) === "IN_PERSON" ? { onlineJoinUrl: null } : {}),
        ...(resolvedVenueId !== undefined ? { venueId: resolvedVenueId } : {}),
        startDate: resolvedStartDate,
        endDate: resolvedEndDate,
      },
        include: { category: true, languages: { select: { id: true, name: true } }, format: { select: { id: true, name: true } }, moduleEnablements: true, physicalVenue: { select: { id: true, name: true, city: true } } },
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message === "venueId must reference an active Venue owned by this organizer") {
      return res.status(400).json({ error: err.message });
    }
    throw err;
  }

  await logAudit({
    actorUserId: req.user!.id,
    action: "event.updated",
    entityType: "Event",
    entityId: event.id,
    metadata: { changedFields: Object.keys(rest) },
  });

  // Ticket holders and registrants are told when a published event moves.
  if (existing.status === "PUBLISHED") {
    await notifyScheduleChange({
      eventId: event.id,
      exhibitionId: null,
      title: event.title,
      before: { startDate: existing.startDate, endDate: existing.endDate, startTime: existing.startTime, endTime: existing.endTime, venue: existing.venue, city: existing.city },
      after: { startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, endTime: event.endTime, venue: event.venue, city: event.city },
      actorUserId: req.user!.id,
    });
  }

  res.json({ event });
});


// Publish an Event through an explicit, server-authoritative transition.
// This keeps publishing distinct from generic edits and gives the UI a
// stable endpoint for a readiness checklist.
router.post("/:id/publish", eventMutationRateLimit, async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:update");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  if (existing.archivedAt) return res.status(409).json({ error: "This event is archived. Restore it before publishing." });
  if (existing.status === "CANCELLED") return res.status(409).json({ error: "Cancelled events cannot be published." });
  if (existing.status === "PUBLISHED") return res.json({ event: existing });
  if (existing.moderationHeldAt) return res.status(409).json({ error: EVENT_HELD_MESSAGE, code: "EVENT_ON_HOLD" });
  if (await isOrganizerOnboardingIncomplete(req.user!)) return res.status(403).json(ONBOARDING_REQUIRED_RESPONSE);
  if (await requireReviewBeforeLive(existing.id, req.user!.id)) return res.status(409).json({ error: EVENT_REVIEW_REQUIRED_MESSAGE, code: "EVENT_REVIEW_REQUIRED" });

  try {
    assertEventPublishReady({
      title: existing.title,
      startDate: existing.startDate,
      endDate: existing.endDate,
      venue: existing.venue,
      city: existing.city,
      attendanceMode: existing.attendanceMode,
    });

    const conflicts = await findVenueScheduleConflicts(
      prisma,
      existing.attendanceMode === "ONLINE" ? null : existing.venueId,
      existing.startDate,
      existing.endDate,
    );
    if (conflicts.length > 0) {
      return res.status(409).json({
        error: venueScheduleConflictMessage(conflicts),
        conflicts: conflicts.map((conflict) => ({
          kind: conflict.kind,
          id: conflict.id,
          name: conflict.name,
          startsAt: conflict.startsAt,
          endsAt: conflict.endsAt,
        })),
      });
    }
  } catch (err) {
    if (err instanceof EventPublishReadinessError) return sendEventPublishReadinessError(res, err);
    throw err;
  }

  // An exhibition's sales, check-in and stall booking read the Exhibition's own status, so publishing its Event
  // must make the Exhibition live too, or the page looks published while nothing can be bought. Same Event-first
  // lock as the exhibition update route, so a publish cannot interleave with a checkout reading that status.
  const linkedExhibitionId = existing.exhibition?.id ?? null;
  const event = await prisma.$transaction(async (tx) => {
    if (linkedExhibitionId) {
      await tx.$queryRaw`SELECT /* event-publish-linked-exhibition */ "id" FROM "events" WHERE "id" = ${existing.id} FOR UPDATE`;
      await tx.exhibition.update({ where: { id: linkedExhibitionId }, data: { status: "live", visibility: "public" } });
    }
    return tx.event.update({
      where: { id: existing.id },
      data: { status: "PUBLISHED", visibility: "public" },
      include: { category: true, moduleEnablements: true, exhibition: { select: { id: true } } },
    });
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: "event.published",
    entityType: "Event",
    entityId: event.id,
    metadata: { statusBefore: existing.status, visibilityBefore: existing.visibility },
  });

  res.json({ event });
});

// ---------------------------------------------------------------------------
// Cancellation: refunds and notices run in the background (lib/eventCancellation.ts).
// ---------------------------------------------------------------------------

function sendCancellationError(res: import("express").Response, err: EventCancellationError) {
  return res.status(eventCancellationErrorStatus(err)).json({ error: err.message, code: err.code, ...(err.cancellationId ? { cancellationId: err.cancellationId } : {}) });
}

const cancelEventSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict();

async function runCancel(req: import("express").Request, res: import("express").Response, eventId: string, reason?: string, successStatus: 200 | 202 = 202) {
  try {
    const cancellation = await cancelEvent({ eventId, user: req.user!, reason });
    kickEventCancellation(cancellation.id);
    const event = await prisma.event.findUniqueOrThrow({
      where: { id: eventId },
      include: { category: true, moduleEnablements: true, physicalVenue: { select: { id: true, name: true, city: true } }, exhibition: { select: { id: true } } },
    });
    return res.status(successStatus).json({ event, cancellation: { id: cancellation.id, status: cancellation.status } });
  } catch (err) {
    if (err instanceof EventCancellationError) return sendCancellationError(res, err);
    throw err;
  }
}

router.get("/:id/cancellation/preview", async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:view");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  try {
    res.json({ preview: await previewEventCancellation(existing.id, req.user!) });
  } catch (err) {
    if (err instanceof EventCancellationError) return sendCancellationError(res, err);
    throw err;
  }
});

router.post("/:id/cancel", eventMutationRateLimit, async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:update");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  const parsed = cancelEventSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  return runCancel(req, res, existing.id, parsed.data.reason);
});

router.get("/:id/cancellation", async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:view");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  try {
    res.json({ cancellation: await getEventCancellationStatus(existing.id, req.user!) });
  } catch (err) {
    if (err instanceof EventCancellationError) return sendCancellationError(res, err);
    throw err;
  }
});

router.post("/:id/cancellation/retry", eventMutationRateLimit, async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:update");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  try {
    const result = await retryFailedCancellationRefunds(existing.id, req.user!);
    if (result.requeued > 0) kickEventCancellation(result.cancellationId);
    res.status(202).json(result);
  } catch (err) {
    if (err instanceof EventCancellationError) return sendCancellationError(res, err);
    throw err;
  }
});

router.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:delete");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  if (existing.archivedAt) return res.status(204).send();

  await prisma.event.update({ where: { id: existing.id }, data: { archivedAt: new Date() } });

  await logAudit({
    actorUserId: req.user!.id,
    action: "event.archived",
    entityType: "Event",
    entityId: existing.id,
    metadata: {},
  });

  res.status(204).send();
});

router.post("/:id/restore", eventMutationRateLimit, async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:delete");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  if (!existing.archivedAt) return res.status(400).json({ error: "This event is not archived" });

  const event = await prisma.event.update({
    where: { id: existing.id },
    data: { archivedAt: null },
    include: { category: true, moduleEnablements: true },
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: "event.restored",
    entityType: "Event",
    entityId: event.id,
    metadata: {},
  });

  res.json({ event });
});

router.get("/:id/modules", async (req, res) => {
  const existing = await loadAuthorizedEvent(req.params.id, req, "event:view");
  if (!existing) return res.status(404).json({ error: "Event not found" });
  if (existing.archivedAt) return res.status(409).json({ error: "This event is archived. Restore it before accessing event modules." });
  const modules = await prisma.eventModuleEnablement.findMany({ where: { eventId: existing.id } });
  res.json({ modules });
});

const setModuleSchema = z.object({
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()).optional(),
});

router.put("/:id/modules/:moduleType", eventMutationRateLimit, async (req, res) => {
  const moduleTypeParam = req.params.moduleType;
  if (!(EVENT_MODULE_VALUES as readonly string[]).includes(moduleTypeParam)) {
    return res.status(400).json({ error: "Invalid module type" });
  }
  const moduleType = moduleTypeParam as (typeof EVENT_MODULE_VALUES)[number];
  const parsed = setModuleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const configResult = validateModuleConfig(moduleType, parsed.data.config);
  if (!configResult.success) {
    return res.status(400).json({ error: "Invalid configuration for module " + moduleType + ": " + configResult.error.issues[0].message });
  }

  // Match Event-native participation's organizer -> Event lock order. A module
  // toggle must not race an application/review that has revalidated enablement.
  const result = await withLockedEventAccess(req.params.id, req.user!, "event:update", async (tx, event) => {
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${event.id} FOR UPDATE`;
    const existing = await tx.event.findFirst({
      where: { id: event.id, organizerId: event.organizerId },
      include: { exhibition: { select: { id: true } } },
    });
    if (!existing) return { kind: "not_found" as const };
    if (existing.archivedAt) return { kind: "archived" as const };

    if (moduleType === "EXHIBITION" && existing.eventType !== "EXHIBITION" && parsed.data.enabled) {
      return { kind: "invalid_exhibition" as const };
    }

    // Stall booking still depends on Exhibition-owned stall inventory.
    // Event-native exhibitor participation and lead capture are now supported.
    const exhibitionOnlyModules = new Set<EventModule>(["STALL_BOOKING"]);
    if (!existing.exhibition && parsed.data.enabled && exhibitionOnlyModules.has(moduleType)) {
      return { kind: "unsupported_standalone" as const };
    }

    const legacyExhibitionModules = new Set([
      "EXHIBITION", "TICKETING", "EXHIBITORS", "STALL_BOOKING",
      "FLOOR_PLAN", "LEADS", "CHECK_IN", "ANALYTICS",
    ]);
    if (existing.exhibition && !parsed.data.enabled && legacyExhibitionModules.has(moduleType)) {
      return { kind: "required_legacy" as const };
    }

    const enablement = await tx.eventModuleEnablement.upsert({
      where: { eventId_moduleType: { eventId: existing.id, moduleType } },
      update: { enabled: parsed.data.enabled, config: configResult.data as Prisma.InputJsonValue },
      create: { eventId: existing.id, moduleType, enabled: parsed.data.enabled, config: configResult.data as Prisma.InputJsonValue },
    });
    return { kind: "ok" as const, enablement };
  }, true);

  if (!result || result.kind === "not_found") return res.status(404).json({ error: "Event not found" });
  if (result.kind === "archived") return res.status(409).json({ error: "This event is archived. Restore it before making changes." });
  if (result.kind === "invalid_exhibition") return res.status(400).json({ error: "The EXHIBITION module is only valid for EXHIBITION events" });
  if (result.kind === "unsupported_standalone") return res.status(400).json({ error: moduleType + " is not yet supported for standalone Universal Events" });
  if (result.kind === "required_legacy") return res.status(409).json({ error: moduleType + " is required for the legacy Exhibition workflow and cannot be disabled until its operational API is migrated" });

  await logAudit({
    actorUserId: req.user!.id,
    action: parsed.data.enabled ? "eventModule.enabled" : "eventModule.disabled",
    entityType: "EventModuleEnablement",
    entityId: result.enablement.id,
    metadata: { eventId: req.params.id, moduleType },
  });
  return res.json({ module: result.enablement });
});

export default router;
