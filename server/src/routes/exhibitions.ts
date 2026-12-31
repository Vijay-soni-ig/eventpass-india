import { STALL_SCHEDULE_SELECT, dayKey, lockSchedule, parseInstalments, planDatesProblem, planToday, stallPlanDate, stallPlanInput, stallPlansSwitchedOn, stallScheduleView } from "../lib/stallPaymentPlans";
import { notifyScheduleChange } from "../lib/eventScheduleChange";
import { isWithinSaleWindow } from "../lib/eventTicketHolds";
import { compareStallCodes } from "../lib/stallCodes";
import { isOrganizerOnboardingIncomplete, ONBOARDING_REQUIRED_RESPONSE } from "../lib/onboarding";
import { createHash } from "node:crypto";
import { exhibitionTicketTypeSold } from "../lib/organizerTicketTypes";
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import QRCode from "qrcode";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { isExhibitionCreationAllowed } from "../lib/platformPolicy";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { uploadCover, uploadFloorPlan, fileUrl, handleUpload } from "../middleware/upload";
import { deleteStoredFile, privateStoredFileReference } from "../lib/storage";
import { copyExhibitionInTx } from "../lib/exhibitionDuplicate";
import { exhibitionMutationRateLimit } from "../middleware/rateLimit";
import { resolveOrganizerId } from "../lib/organizer";
import { organizerIdsWithPermission, hasAnyOrganizerMembership } from "../lib/access";
import { can, organizerCan } from "../lib/permissions";
import { dateString } from "../lib/validation";
import { PUBLIC_EVENT_STATUSES } from "../lib/eventLifecycle";
import { publicEventUrl } from "./sitemap";
import { EVENT_HELD_MESSAGE, isEventHeld } from "../lib/eventModeration";
import { EVENT_REVIEW_REQUIRED_MESSAGE, EVENT_REVIEW_SAVE_DRAFT_MESSAGE, requireReviewBeforeLive, reviewAppliesToNewEvent } from "../lib/eventReview";
import { logAudit } from "../lib/audit";
import { endStallClaims, offerFreedStalls } from "../lib/stallRelease";
import { boothDesignSelect, boothDesignView, eventIsOver, reviewBoothDesignSchema } from "../lib/boothDesign";
import { enqueueBoothDesignReviewed, enqueueExhibitorApplicationReviewed } from "../lib/exhibitorLifecycleNotificationService";
import {
  COMMERCIAL_STALL_FIELDS,
  MAX_BULK_STALLS,
  MAX_PRICE_ADJUST_PERCENT,
  MIN_PRICE_ADJUST_PERCENT,
  adjustedPrice,
  assignDefaultStallCodes,
  STALL_FEATURES,
  isDuplicateStallCode,
  normalizeStallCode,
  normalizeStallFeatures,
  normalizeStallNote,
  normalizeZone,
  stallDeleteBlock,
  stallEditBlock,
} from "../lib/stallRules";
import { RESERVATION_EXPIRY_MS, releaseExpiredReservations } from "../lib/stallReservationExpiry";
import { holdEndProblem, holdIsActive } from "../lib/stallHolds";
import {
  lockOrganizerForEntitlement,
  assertCanCreateExhibition,
  assertCanAddExhibitor,
  assertCanCreateStall,
  EntitlementError,
  sendEntitlementError,
  logTrialConsumed,
  logEntitlementBlocked,
} from "../lib/entitlementService";
import { archiveBlocker } from "../lib/archiveGuard";
import { generateFollowerNotifications } from "../lib/notificationService";
import { linkNewEventToExhibition, syncLinkedEventFields, syncLegacyTicketTypeToEventTicketType } from "../lib/eventMapping";
import { findVenueScheduleConflicts, venueScheduleConflictMessage } from "../lib/venueScheduleConflicts";
import { eventImageAddress } from "../lib/imageAddress";
import {
  EXHIBITION_LIST_SORTS,
  EXHIBITION_LIST_VIEWS,
  exhibitionDeleteBlockers,
  listOrganizerExhibitions,
} from "../lib/organizerExhibitionList";

const router = Router();

/** The most "You are here" signs made in one request; the page asks in parts for a bigger hall. */
const MAX_HALL_SIGNS = 300;

router.use(requireAuth, requireOrganizerAccess);

// Phase 23.5 — the audit found this entire route file had no rate limiting
// at all, unlike every other mutation-heavy route file in this codebase.
// Scoped deliberately narrow: only the exhibition-level mutations
// (create/update/delete/duplicate/cover/floor-plan) — the higher-stakes,
// naturally low-frequency actions. NOT applied blanket-wide to every
// mutation in this file: ticket/stall/exhibitor-review sub-routes are
// legitimately called many times in one sitting while an organizer builds
// out a floor plan (a Growth-plan organizer may configure up to 150 stalls —
// an earlier, broader version of this limiter blocked exactly that
// legitimate bulk workflow, caught by entitlementDowngrade.test.ts's
// 29-stall creation test).

// ---------------------------------------------------------------------------
// Phase 23.5 — server-authoritative publish readiness. The audit found
// `status` was just another field in the generic create/update payload, with
// literally no gate on transitioning to "live" — an organizer (or a direct
// API call) could publish an event with no dates, no venue, and zero ticket
// types. This checklist is intentionally minimal: only what a public event
// page and this platform's core "sell tickets" purpose actually require —
// not every field the form happens to collect (refundPolicy/terms/category
// remain optional at every status, matching existing public-page behavior
// where their absence renders fine). Deliberately does NOT require a ticket
// type: an already-existing, intentional test
// (phase22cConsolidation.test.ts, "an event with no ticket types has no
// price to compare") proves the product already supports and relies on a
// live event with zero ticket types (e.g. a stall/exhibitor-only event) —
// requiring one here would break a real, evidenced-supported use case, not
// just a test.
// ---------------------------------------------------------------------------
class PublishReadinessError extends Error {
  constructor(public missing: string[]) {
    super(`Cannot publish — missing: ${missing.join(", ")}`);
  }
}

function assertPublishReady(fields: {
  name: string;
  startDate: Date | null;
  endDate: Date | null;
  venue: string | null;
  city: string | null;
}): void {
  const missing: string[] = [];
  if (!fields.name.trim()) missing.push("event name");
  if (!fields.startDate) missing.push("start date");
  if (!fields.endDate) missing.push("end date");
  if (!fields.venue?.trim()) missing.push("venue");
  if (!fields.city?.trim()) missing.push("city");
  if (missing.length > 0) throw new PublishReadinessError(missing);
}

function sendPublishReadinessError(res: import("express").Response, err: PublishReadinessError) {
  return res.status(400).json({ error: err.message, missing: err.missing });
}

class InvalidVenueError extends Error {
  constructor() {
    super("venueId must reference an active Venue owned by this organizer");
  }
}

async function assertVenueBelongsToOrganizer(
  tx: import("@prisma/client").Prisma.TransactionClient,
  organizerId: string,
  venueId: string | null | undefined,
): Promise<void> {
  if (venueId === undefined || venueId === null) return;
  const venue = await tx.venue.findFirst({
    where: { id: venueId, organizerId, status: "active", archivedAt: null },
    select: { id: true },
  });
  if (!venue) throw new InvalidVenueError();
}

// Phase 23.5 — date-ordering validation did not exist server-side at all
// (only the frontend checked it) — a direct API call could create/update an
// exhibition with endDate before startDate. Checked here directly against
// resolved Date objects (not as a zod .refine on the create/update schemas)
// because the update route only ever receives the fields actually present in
// a given PUT body — validating the FINAL merged state (existing + incoming)
// needs values a schema-level refine can't see.
class InvalidDateOrderError extends Error {
  constructor() {
    super("End date cannot be before start date");
  }
}

function assertValidDateOrder(startDate: Date | null, endDate: Date | null): void {
  if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
    throw new InvalidDateOrderError();
  }
}

// "Managed" access (edit tickets/stalls/uploads) requires a membership role
// whose permissions include exhibition:update — not just being the
// original creator, matching the V2 rule that an Organizer (not a single
// user) owns the exhibition.
async function loadWithPermission(
  exhibitionId: string,
  user: Express.Request["user"],
  permission: Parameters<typeof organizerIdsWithPermission>[1],
) {
  const organizerIds = await organizerIdsWithPermission(user!, permission);
  if (organizerIds.length === 0) return null;
  return prisma.exhibition.findFirst({
    where: {
      id: exhibitionId,
      organizerId: { in: organizerIds },
      OR: [{ eventId: null }, { event: { archivedAt: null } }],
    },
  });
}

const loadManaged = (exhibitionId: string, user: Express.Request["user"]) =>
  loadWithPermission(exhibitionId, user, "exhibition:update");

async function requireManagedExhibitionBeforeUpload(req: Request, res: Response, next: NextFunction) {
  try {
    const exhibition = await loadManaged(req.params.id, req.user);
    if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });
    return next();
  } catch (error) {
    return next(error);
  }
}

router.get("/", async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "exhibition:view");
  const exhibitions = organizerIds.length
    ? await prisma.exhibition.findMany({
        where: {
          organizerId: { in: organizerIds },
          OR: [{ eventId: null }, { event: { archivedAt: null } }],
        },
        include: {
          ticketTypes: true,
          stalls: {
            include: {
              exhibitionExhibitor: { select: { business: { select: { companyName: true } } } },
              heldFor: { select: { business: { select: { companyName: true } } } },
            },
          },
          event: { select: { id: true } },
          _count: { select: { stallBookings: true } },
        },
        orderBy: { createdAt: "desc" },
      })
    : [];
  // A stall booked through an exhibitor participation has no buyerName of its
  // own (that column belongs to the older direct-booking flow), so the stalls
  // screen showed "—" for every exhibitor booking. Fall back to the business.
  res.json({
    exhibitions: exhibitions.map(({ event, stalls, ...exhibition }) => ({
      ...exhibition,
      stalls: stalls.map(({ exhibitionExhibitor, heldFor, ...stall }) => ({
        ...stall,
        buyerName: stall.buyerName ?? exhibitionExhibitor?.business.companyName ?? null,
        // Only an active hold is reported; an expired one reads as no hold.
        heldForName: holdIsActive(stall) ? (heldFor?.business.companyName ?? "An exhibitor") : null,
        holdActive: holdIsActive(stall),
      })),
      eventId: event?.id ?? null,
    })),
  });
});

const overviewQuery = z.object({
  view: z.enum(EXHIBITION_LIST_VIEWS).default("all"),
  search: z.string().trim().max(200).optional(),
  sort: z.enum(EXHIBITION_LIST_SORTS).default("createdAt_desc"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// One page of the organizer's exhibitions with what each has sold, for the
// Exhibitions list. Money only for members who may see payments.
router.get("/overview", async (req, res) => {
  const parsed = overviewQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid list options" });
  const { view, search, sort, page, limit } = parsed.data;
  const [organizerIds, moneyOrganizerIds] = await Promise.all([
    organizerIdsWithPermission(req.user!, "exhibition:view"),
    organizerIdsWithPermission(req.user!, "payment:view"),
  ]);
  const result = await listOrganizerExhibitions(organizerIds, moneyOrganizerIds, { view, search, sort, page, pageSize: limit });
  res.json({
    ...result,
    page,
    pageSize: limit,
    showRevenue: organizerIds.some((id) => moneyOrganizerIds.includes(id)),
  });
});

const ticketInput = z.object({
  name: z.string().trim().min(1).max(160),
  price: z
    .number()
    .finite()
    .min(0)
    .max(99999999.99)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Price can have at most 2 decimal places"),
  quantity: z.number().int().min(0).max(100000000),
  taxPercent: z.number().finite().min(0).max(100).default(0),
  visible: z.boolean().default(true),
  /** Good for every day of the exhibition instead of one chosen day. */
  allDays: z.boolean().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  saleStartsAt: z.string().datetime().nullable().optional(),
  saleEndsAt: z.string().datetime().nullable().optional(),
});

/** A sale window that closes before it opens would never sell. */
function saleWindowError(start?: string | Date | null, end?: string | Date | null) {
  return start && end && new Date(start).getTime() >= new Date(end).getTime() ? "Sale end must be after sale start" : null;
}

const stallInput = z.object({
  code: z.string().optional(),
  stallType: z.enum(["premium", "standard", "basic", "corner", "island"]).optional(),
  size: z.string().optional(),
  zone: z.string().max(60).nullable().optional(),
  features: z.array(z.enum(STALL_FEATURES)).max(STALL_FEATURES.length).optional(),
  note: z.string().max(200).nullable().optional(),
  price: z.number().nonnegative(),
  posX: z.number().optional(),
  posY: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
});

const createSchema = z.object({
  name: z.string().min(1),
  category: z.string().optional(),
  description: z.string().optional(),
  venue: z.string().optional(),
  venueId: z.string().uuid().nullable().optional(),
  city: z.string().optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  status: z.enum(["draft", "live", "paused", "completed"]).default("draft"),
  visibility: z.enum(["public", "private"]).default("public"),
  refundPolicy: z.string().optional(),
  terms: z.string().optional(),
  // A cover address (upload through POST /api/events/cover, or a link). The SEO fields live on the paired Event.
  coverImageUrl: eventImageAddress.optional(),
  seoTitle: z.string().trim().max(70).optional(),
  seoDescription: z.string().trim().max(160).optional(),
  seoImageUrl: eventImageAddress.optional().or(z.literal("")),
  ticketTypes: z.array(ticketInput).default([]),
  stalls: z.array(stallInput).default([]),
  // What a brochure usually has too, saved with the exhibition so a draft from one arrives complete or not at all.
  halls: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  faqs: z.array(z.object({ question: z.string().trim().min(1).max(200), answer: z.string().trim().min(1).max(2000) })).max(20).default([]),
});

router.post("/", exhibitionMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  if (!(await isExhibitionCreationAllowed())) {
    return res.status(403).json({ error: "New exhibition creation is temporarily disabled." });
  }
  if (await isOrganizerOnboardingIncomplete(req.user!)) return res.status(403).json(ONBOARDING_REQUIRED_RESPONSE);
  const badWindow = parsed.data.ticketTypes.map((t) => saleWindowError(t.saleStartsAt, t.saleEndsAt)).find(Boolean);
  if (badWindow) return res.status(400).json({ error: badWindow });
  const { ticketTypes, stalls, halls, faqs, startDate, endDate, venueId, seoTitle, seoDescription, seoImageUrl, ...rest } = parsed.data;
  const hallNames = [...new Set(halls)];
  const resolvedStartDate = startDate ? new Date(startDate) : null;
  const resolvedEndDate = endDate ? new Date(endDate) : null;
  try {
    assertValidDateOrder(resolvedStartDate, resolvedEndDate);
    if (rest.status === "live") {
      assertPublishReady({ name: rest.name, startDate: resolvedStartDate, endDate: resolvedEndDate, venue: rest.venue ?? null, city: rest.city ?? null });
    }
  } catch (err) {
    if (err instanceof InvalidDateOrderError) return res.status(400).json({ error: err.message });
    if (err instanceof PublishReadinessError) return sendPublishReadinessError(res, err);
    throw err;
  }
  const creatableOrganizerIds = await organizerIdsWithPermission(req.user!, "exhibition:create");
  let organizerId: string;
  if (creatableOrganizerIds.length > 0) {
    organizerId = creatableOrganizerIds[0];
  } else if (await hasAnyOrganizerMembership(req.user!.id)) {
    // Has a real membership (e.g. finance/marketing/scanner) but that role
    // doesn't grant exhibition:create — deny, never silently bootstrap a
    // second organizer as a side-channel around the permission check.
    return res.status(403).json({ error: "You do not have permission to create exhibitions" });
  } else {
    organizerId = await resolveOrganizerId(req.user!.id);
  }

  if (rest.status === "live" && (await reviewAppliesToNewEvent(organizerId))) {
    return res.status(409).json({ error: EVENT_REVIEW_SAVE_DRAFT_MESSAGE, code: "EVENT_REVIEW_REQUIRED" });
  }

  try {
    let trialFirstExhibition = false;
    const exhibition = await prisma.$transaction(async (tx) => {
      await assertVenueBelongsToOrganizer(tx, organizerId, venueId);
      await lockOrganizerForEntitlement(tx, organizerId);
      const { wasTrialFirstExhibition } = await assertCanCreateExhibition(tx, organizerId);
      trialFirstExhibition = wasTrialFirstExhibition;
      if (stalls.length > 0) await assertCanCreateStall(tx, organizerId, stalls.length);

      const created = await tx.exhibition.create({
        data: {
          ...rest,
          ownerId: req.user!.id,
          organizerId,
          startDate: resolvedStartDate ?? undefined,
          endDate: resolvedEndDate ?? undefined,
          ticketTypes: { create: ticketTypes },
          stalls: { create: assignDefaultStallCodes(stalls) },
          halls: { create: hallNames.map((name, sortOrder) => ({ name, sortOrder })) },
          faqs: { create: faqs.map((faq, sortOrder) => ({ ...faq, sortOrder })) },
        },
      });

      // ETX-EVENT-001C — every Exhibition gets its paired Event created and
      // linked in this same transaction, so "Exhibition created" and "Event
      // exists and Exhibition.eventId is set" always commit or roll back
      // together. See lib/eventMapping.ts.
      await linkNewEventToExhibition(tx, created, venueId);
      // SEO details belong to the paired Event (the cover is mirrored from the Exhibition by the link above).
      if (seoTitle || seoDescription || seoImageUrl) {
        const linked = await tx.exhibition.findUniqueOrThrow({ where: { id: created.id }, select: { eventId: true } });
        if (linked.eventId) {
          await tx.event.update({ where: { id: linked.eventId }, data: { seoTitle: seoTitle || null, seoDescription: seoDescription || null, seoImageUrl: seoImageUrl || null } });
        }
      }

      return tx.exhibition.findUniqueOrThrow({
        where: { id: created.id },
        include: { ticketTypes: true, stalls: true, event: { select: { id: true } } },
      });
    });
    if (trialFirstExhibition) await logTrialConsumed(organizerId, req.user!.id, exhibition.id);
    await logAudit({
      actorUserId: req.user!.id,
      action: "exhibition.created",
      entityType: "Exhibition",
      entityId: exhibition.id,
      metadata: { organizerId, name: exhibition.name, status: exhibition.status },
    });
    // Notification audit finding: notifyFollowersOfExhibitionChange was only
    // ever called from the PUT/update route below, so an exhibition created
    // DIRECTLY as status "live" + visibility "public" (both allowed here —
    // see createSchema/assertPublishReady above) never fired EVENT_PUBLISHED
    // for followers. Reuse the same before/after diff helper with a
    // synthetic "before" that is deliberately never live+public, so only the
    // EVENT_PUBLISHED branch can fire (that branch returns immediately and
    // never falls through to the update-only EVENT_UPDATED/DATE_CHANGED
    // checks, which don't apply to a brand-new exhibition).
    await notifyFollowersOfExhibitionChange(
      { status: "draft", visibility: "private", name: exhibition.name, venue: exhibition.venue, city: exhibition.city, startDate: null, endDate: null },
      exhibition,
    );
    res.status(201).json({ exhibition });
  } catch (err) {
    if (err instanceof InvalidVenueError) return res.status(400).json({ error: err.message });
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(organizerId, req.user!.id, err);
      return sendEntitlementError(res, err, { organizerId });
    }
    throw err;
  }
});

// Live stall activity for the organizer's live map: who has each stall and when it last changed. Reads only, but
// it first releases expired reservations (and offers waitlisted stalls) like the other organizer reads, so the
// picture matches what exhibitors see.
router.get("/:id/live-stalls", async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibition:view");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  await releaseExpiredReservations(existing.id);
  const rows = await prisma.stall.findMany({
    where: { exhibitionId: existing.id },
    select: {
      id: true,
      code: true,
      stallType: true,
      zone: true,
      price: true,
      status: true,
      reservedAt: true,
      updatedAt: true,
      heldForId: true,
      heldUntil: true,
      buyerName: true,
      exhibitionExhibitor: { select: { business: { select: { companyName: true } } } },
      heldFor: { select: { business: { select: { companyName: true } } } },
    },
    orderBy: [{ updatedAt: "desc" }],
  });
  // When each stall was first taken, for the sell-out replay: its first paid booking, else when it was reserved.
  // A stall assigned without either has no time and simply appears at the end of the replay.
  const firstPaid = await prisma.stallBooking.groupBy({
    by: ["stallId"],
    where: { exhibitionId: existing.id, paymentStatus: { in: ["paid", "partially_refunded"] } },
    _min: { createdAt: true },
  });
  const paidAt = new Map(firstPaid.map((row) => [row.stallId, row._min.createdAt]));
  const stalls = rows.map(({ exhibitionExhibitor, heldFor, heldForId, heldUntil, ...stall }) => {
    const holdActive = holdIsActive({ heldForId, heldUntil });
    const taken = stall.status !== "available";
    return {
      ...stall,
      takenAt: taken ? (paidAt.get(stall.id) ?? stall.reservedAt ?? null) : null,
      price: Number(stall.price),
      exhibitorName: stall.buyerName ?? exhibitionExhibitor?.business.companyName ?? (exhibitionExhibitor ? "An exhibitor" : null),
      holdActive,
      heldForName: holdActive ? (heldFor?.business.companyName ?? "An exhibitor") : null,
    };
  });
  res.json({ stalls, asOf: new Date().toISOString() });
});

// The live hall pulse: lead scans per stall in the last 15 and 60 minutes, for the organizer's live map. Counts only,
// no visitor details. A lead without a stall counts for the stall its exhibitor was given.
router.get("/:id/live-leads", async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibition:view");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const now = Date.now();
  const asOf = new Date(now).toISOString();
  if (!existing.eventId) return res.json({ stalls: [], asOf });
  const hourAgo = new Date(now - 60 * 60_000);
  const quarterAgo = now - 15 * 60_000;
  const [leads, stalls] = await Promise.all([
    prisma.eventLead.findMany({
      where: { eventId: existing.eventId, capturedAt: { gte: hourAgo }, OR: [{ stallId: { not: null } }, { exhibitionExhibitorId: { not: null } }] },
      select: { stallId: true, exhibitionExhibitorId: true, capturedAt: true },
      take: 50_000,
    }),
    prisma.stall.findMany({ where: { exhibitionId: existing.id }, select: { id: true, exhibitionExhibitorId: true } }),
  ]);
  const stallIds = new Set(stalls.map((stall) => stall.id));
  const stallOfExhibitor = new Map<string, string>();
  for (const stall of stalls) if (stall.exhibitionExhibitorId && !stallOfExhibitor.has(stall.exhibitionExhibitorId)) stallOfExhibitor.set(stall.exhibitionExhibitorId, stall.id);
  const counts = new Map<string, { last15: number; last60: number }>();
  for (const lead of leads) {
    const stallId = lead.stallId && stallIds.has(lead.stallId) ? lead.stallId : lead.exhibitionExhibitorId ? stallOfExhibitor.get(lead.exhibitionExhibitorId) : undefined;
    if (!stallId) continue;
    const count = counts.get(stallId) ?? { last15: 0, last60: 0 };
    count.last60 += 1;
    if (lead.capturedAt.getTime() >= quarterAgo) count.last15 += 1;
    counts.set(stallId, count);
  }
  res.json({ stalls: [...counts].map(([stallId, count]) => ({ stallId, ...count })), asOf });
});

// QR codes for the "You are here" signs an organizer prints for a hall: each opens the public event page with the
// visitor on the hall map at that place (`here`: a stall, or an entrance or service on the published plan). Those last
// get a new id whenever the plan is changed and published again, so they carry a stall beside them too (`near`).
const hallSignCodesSchema = z.object({
  signs: z.array(z.object({ here: z.string().uuid(), near: z.string().uuid().optional() })).min(1).max(MAX_HALL_SIGNS),
});
router.post("/:id/hall-sign-codes", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibition:view");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = hallSignCodesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: `Choose between 1 and ${MAX_HALL_SIGNS} signs` });
  const event = existing.eventId
    ? await prisma.event.findFirst({ where: { id: existing.eventId, status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public", archivedAt: null }, select: { id: true } })
    : null;
  if (!event) return res.status(409).json({ error: "Signs open the event's public page, so the event must be published and public first", code: "EVENT_NOT_PUBLIC" });

  const ids = [...new Set(parsed.data.signs.flatMap((sign) => [sign.here, ...(sign.near ? [sign.near] : [])]))];
  const [stalls, elements] = await Promise.all([
    prisma.stall.findMany({ where: { exhibitionId: existing.id, id: { in: ids } }, select: { id: true } }),
    prisma.floorPlanElement.findMany({ where: { id: { in: ids }, floorPlan: { exhibitionId: existing.id, status: "published" } }, select: { id: true } }),
  ]);
  const stallIds = new Set(stalls.map((stall) => stall.id));
  const placeIds = new Set([...stallIds, ...elements.map((element) => element.id)]);
  if (parsed.data.signs.some((sign) => !placeIds.has(sign.here) || (sign.near && !stallIds.has(sign.near)))) {
    return res.status(400).json({ error: "The plan has changed. Reload the page and try again", code: "PLAN_CHANGED" });
  }

  const codes = await Promise.all(
    parsed.data.signs.map((sign) => {
      const url = new URL(publicEventUrl(event.id));
      url.searchParams.set("here", sign.here);
      if (sign.near) url.searchParams.set("near", sign.near);
      url.searchParams.set("utm_source", "hall-sign");
      return QRCode.toString(url.toString(), { type: "svg", errorCorrectionLevel: "M", margin: 1 });
    })
  );
  res.json({ codes });
});

// Every exhibitor application and participation across the exhibitions the
// user may view exhibitors for, in one request (the organizer's Exhibitors
// page used to fan out one call per exhibition). Same scope as
// GET /:id/exhibitors: organizers where the user holds exhibitionExhibitor:view,
// exhibitions whose event is not archived. Registered before /:id so
// "exhibitors" is never read as an exhibition id.
router.get("/exhibitors", async (req, res) => {
  const [organizerIds, eventOrganizerIds] = await Promise.all([
    organizerIdsWithPermission(req.user!, "exhibitionExhibitor:view"),
    organizerIdsWithPermission(req.user!, "eventExhibitor:view"),
  ]);
  // Exhibitors also apply to other kinds of events that have the Exhibitors module on;
  // the organizer's Exhibitors page lists both. Same scope as GET /api/event-exhibitor-participations/events/:id.
  const eventsWithExhibitors = {
    organizerId: { in: eventOrganizerIds },
    archivedAt: null,
    eventType: { not: "EXHIBITION" as const },
    exhibition: { is: null },
    moduleEnablements: { some: { moduleType: "EXHIBITORS" as const, enabled: true } },
  };
  const [events, eventParticipants] = eventOrganizerIds.length
    ? await Promise.all([
        prisma.event.findMany({
          where: eventsWithExhibitors,
          select: { id: true, title: true, status: true, startDate: true },
          orderBy: { createdAt: "desc" },
        }),
        prisma.eventExhibitorParticipation.findMany({
          where: { event: eventsWithExhibitors },
          select: {
            id: true, eventId: true, status: true, applicationNote: true, reviewNote: true, createdAt: true,
            business: { select: { id: true, companyName: true } },
            event: { select: { title: true } },
          },
          orderBy: { createdAt: "asc" },
        }),
      ])
    : [[], []];
  const eventRows = eventParticipants.map(({ event, ...participation }) => ({ ...participation, eventName: event.title }));
  if (organizerIds.length === 0) return res.json({ exhibitions: [], participants: [], events, eventParticipants: eventRows });
  const visibleExhibitions = {
    organizerId: { in: organizerIds },
    OR: [{ eventId: null }, { event: { archivedAt: null } }],
  };
  const [exhibitions, participants] = await Promise.all([
    prisma.exhibition.findMany({
      where: visibleExhibitions,
      select: { id: true, name: true, status: true, startDate: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.exhibitionExhibitor.findMany({
      where: { exhibition: visibleExhibitions },
      include: {
        business: { select: { id: true, companyName: true } },
        stalls: { select: { id: true, code: true }, orderBy: { code: "asc" } },
        exhibition: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  res.json({
    exhibitions,
    participants: participants.map(({ exhibition, ...participant }) => ({ ...participant, exhibitionName: exhibition.name })),
    events,
    eventParticipants: eventRows,
  });
});

router.get("/:id", async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "exhibition:view");
  const exhibition = organizerIds.length
    ? await prisma.exhibition.findFirst({
        where: {
          id: req.params.id,
          organizerId: { in: organizerIds },
          OR: [{ eventId: null }, { event: { archivedAt: null } }],
        },
        include: { ticketTypes: true, stalls: true, event: { select: { id: true, venueId: true } } },
      })
    : null;
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  // Phase 30 (FP-05): release any expired reservation before returning
  // stalls, so the organizer's own dashboard/editor/preview never shows a
  // "reserved" stall that's actually timed out.
  await releaseExpiredReservations(exhibition.id);
  const refreshed = await prisma.exhibition.findFirstOrThrow({
    where: { id: exhibition.id },
    include: { ticketTypes: true, stalls: true, event: { select: { id: true } } },
  });
  res.json({ exhibition: { ...refreshed, eventId: refreshed.event?.id ?? null } });
});

// Do not derive this PATCH/PUT schema with .partial() from createSchema:
// Zod 4 applies defaults to omitted properties when partializing defaulted
// fields. That would silently reset status to "draft" and visibility to
// "public" on unrelated updates, suppressing live-event notifications.
// Every field here is optional and intentionally has no default.
const updateSchema = z.object({
  name: z.string().min(1).optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  venue: z.string().optional(),
  venueId: z.string().uuid().nullable().optional(),
  city: z.string().optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  status: z.enum(["draft", "live", "paused", "completed"]).optional(),
  visibility: z.enum(["public", "private"]).optional(),
  refundPolicy: z.string().optional(),
  terms: z.string().optional(),
  // An uploaded image address or a link; an empty string removes the cover.
  coverImageUrl: eventImageAddress.or(z.literal("").transform(() => null)).optional(),
});

router.put("/:id", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadManaged(req.params.id, req.user);
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { startDate, endDate, venueId, ...rest } = parsed.data;
  if (rest.status === "live" && existing.status !== "live" && (await isOrganizerOnboardingIncomplete(req.user!))) {
    return res.status(403).json(ONBOARDING_REQUIRED_RESPONSE);
  }

  // A platform hold keeps the event off sale; only a super admin can release it.
  if (rest.status === "live" && existing.status !== "live" && (await isEventHeld(existing.eventId))) {
    return res.status(409).json({ error: EVENT_HELD_MESSAGE, code: "EVENT_ON_HOLD" });
  }
  // A new organizer's first event is checked by a super admin before it goes live (only while that review is switched on).
  if (rest.status === "live" && existing.status !== "live" && (await requireReviewBeforeLive(existing.eventId, req.user!.id))) {
    return res.status(409).json({ error: EVENT_REVIEW_REQUIRED_MESSAGE, code: "EVENT_REVIEW_REQUIRED" });
  }

  // Cancelled is terminal: it was reached through the cancel flow, which refunded
  // everyone. Re-opening sales here would sell tickets nobody refunds again.
  if (existing.status === "cancelled" && rest.status !== undefined) {
    return res.status(409).json({ error: "This exhibition was cancelled and can't be reopened." });
  }

  // Phase 23.5 — validated against the FINAL merged state (existing values
  // for anything this particular PUT body doesn't touch), not just the
  // fields present in this request — a client that PUTs only {endDate: ...}
  // must not be able to leave an existing startDate stranded after it.
  const finalStartDate = startDate ? new Date(startDate) : existing.startDate;
  const finalEndDate = endDate ? new Date(endDate) : existing.endDate;
  const finalStatus = rest.status ?? existing.status;

  try {
    assertValidDateOrder(finalStartDate, finalEndDate);

    // A date change must not strand a ticket's chosen visit date outside the
    // new [startDate, endDate] window (a visitor holding a ticket for a date
    // the event no longer covers). Orders keep the visit date on their
    // reservation. Only queried when a date is actually changing.
    if ((startDate || endDate) && (finalStartDate || finalEndDate)) {
      const heldVisitDates = (range: { lt: Date } | { gt: Date }) =>
        existing.eventId
          ? prisma.eventTicketReservation.count({
              where: { eventId: existing.eventId, visitDate: { not: null, ...range }, order: { is: { status: { in: ["PAID", "PAYMENT_PENDING"] } } } },
            })
          : Promise.resolve(0);
      const strandedBeforeStart = finalStartDate ? await heldVisitDates({ lt: finalStartDate }) : 0;
      const strandedAfterEnd = finalEndDate ? await heldVisitDates({ gt: finalEndDate }) : 0;
      if (strandedBeforeStart > 0 || strandedAfterEnd > 0) {
        return res.status(409).json({
          error: "This date change would leave one or more existing ticket bookings' visit dates outside the new event dates. Adjust the range or contact affected visitors first.",
        });
      }
    }

    if (finalStatus === "live") {
      assertPublishReady({
        name: rest.name ?? existing.name,
        startDate: finalStartDate,
        endDate: finalEndDate,
        venue: rest.venue ?? existing.venue,
        city: rest.city ?? existing.city,
      });

      const linkedEvent = existing.eventId
        ? await prisma.event.findUnique({ where: { id: existing.eventId }, select: { venueId: true } })
        : null;
      const finalVenueId = venueId !== undefined ? venueId : linkedEvent?.venueId ?? null;
      const conflicts = await findVenueScheduleConflicts(
        prisma,
        finalVenueId,
        finalStartDate,
        finalEndDate,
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
    }
  } catch (err) {
    if (err instanceof InvalidDateOrderError) return res.status(400).json({ error: err.message });
    if (err instanceof PublishReadinessError) return sendPublishReadinessError(res, err);
    throw err;
  }

  let exhibition;
  try {
    exhibition = await prisma.$transaction(async (tx) => {
      await assertVenueBelongsToOrganizer(tx, existing.organizerId, venueId);

      // Checkout locks Event before reservation and reads linked Exhibition state
      // inside that transaction. Lifecycle writes must take the same Event-first
      // lock before changing Exhibition state, or a pause can race an order open.
      if (existing.eventId) {
        const linkedEventLocked = await tx.$queryRaw<{ id: string }[]>`
          SELECT /* exhibition-lifecycle-update */ "id"
          FROM "events"
          WHERE "id" = ${existing.eventId} AND "archivedAt" IS NULL
          FOR UPDATE
        `;
        if (linkedEventLocked.length === 0) throw new Error("LINKED_EVENT_NOT_FOUND");
      }

      const updated = await tx.exhibition.update({
        where: { id: existing.id },
        data: {
          ...rest,
          startDate: startDate ? new Date(startDate) : undefined,
          endDate: endDate ? new Date(endDate) : undefined,
        },
      });
    // ETX-EVENT-001C — a no-op unless this Exhibition already has a linked
    // Event (every Exhibition created after this ticket, plus any
    // pre-existing one the 001B backfill has already caught up). Never
    // creates an Event here, only mirrors fields onto the existing link, in
    // the same transaction as the Exhibition write itself.
    await syncLinkedEventFields(tx, updated);
    if (venueId !== undefined && updated.eventId) {
      await tx.event.update({ where: { id: updated.eventId }, data: { venueId: venueId ?? null } });
    }
      return tx.exhibition.findUniqueOrThrow({
        where: { id: updated.id },
        include: { ticketTypes: true, stalls: true, event: { select: { id: true, venueId: true } } },
      });
    });
  } catch (err) {
    if (err instanceof InvalidVenueError) return res.status(400).json({ error: err.message });
    if (err instanceof Error && err.message === "LINKED_EVENT_NOT_FOUND") {
      return res.status(404).json({ error: "Exhibition not found" });
    }
    throw err;
  }

  await notifyFollowersOfExhibitionChange(existing, exhibition);
  // People who already hold tickets, registrations or stalls are told about a new date or venue.
  // Drafts are not visitor-facing, so nothing is sent for them.
  if (exhibition.status === "live") {
    await notifyScheduleChange({
      eventId: exhibition.event?.id ?? null,
      exhibitionId: exhibition.id,
      title: exhibition.name,
      before: { startDate: existing.startDate, endDate: existing.endDate, venue: existing.venue, city: existing.city },
      after: { startDate: exhibition.startDate, endDate: exhibition.endDate, venue: exhibition.venue, city: exhibition.city },
      actorUserId: req.user!.id,
    });
  }

  await logAudit({
    actorUserId: req.user!.id,
    action:
      existing.status !== "live" && exhibition.status === "live"
        ? "exhibition.published"
        : existing.status === "live" && exhibition.status !== "live"
        ? "exhibition.unpublished"
        : "exhibition.updated",
    entityType: "Exhibition",
    entityId: exhibition.id,
    metadata: { changedFields: Object.keys(rest), statusBefore: existing.status, statusAfter: exhibition.status },
  });

  res.json({ exhibition: { ...exhibition, eventId: exhibition.event?.id ?? null } });
});

// Phase 22.3 — follower engagement notifications, triggered from the
// business event (a successful exhibition update), never from the
// frontend. Fires only for a live+public event (draft/private changes are
// never visitor-facing) and only for the specific transitions the phase
// scoped in: newly published (draft/paused -> live+public), a materially
// changed date on an already-published event, or another meaningful public
// field changing. Deliberately does NOT fire for every field in
// updateSchema — e.g. refundPolicy/terms/category changes are not
// considered notification-worthy. Never throws: a notification failure
// must not turn a successful exhibition update into a failed request (see
// notificationService.ts's own doc comment).
async function notifyFollowersOfExhibitionChange(
  before: { status: string; visibility: string; name: string; venue: string | null; city: string | null; startDate: Date | null; endDate: Date | null },
  after: { id: string; organizerId: string; status: string; visibility: string; name: string; venue: string | null; city: string | null; startDate: Date | null; endDate: Date | null; updatedAt: Date }
) {
  const wasLivePublic = before.status === "live" && before.visibility === "public";
  const isLivePublic = after.status === "live" && after.visibility === "public";
  if (!isLivePublic) return;

  // Millisecond timestamps are not a reliable uniqueness boundary: two
  // legitimate updates can persist within the same millisecond. Include the
  // notification-relevant event state so distinct updates cannot collide on
  // the durable notification idempotency key.
  // Keep the durable idempotency key bounded regardless of organizer-
  // supplied event text. The hash still changes for every notification-relevant
  // state change, even when two updates share the same millisecond timestamp.
  const sourceVersion = createHash("sha256").update(JSON.stringify({
    updatedAt: after.updatedAt.toISOString(),
    name: after.name,
    venue: after.venue,
    city: after.city,
    startDate: after.startDate?.toISOString() ?? null,
    endDate: after.endDate?.toISOString() ?? null,
  })).digest("hex");
  const actionUrl = `/exhibition/${after.id}`;

  if (!wasLivePublic) {
    const organizer = await prisma.organizer.findUnique({ where: { id: after.organizerId }, select: { name: true } });
    await generateFollowerNotifications({
      organizerId: after.organizerId,
      type: "EVENT_PUBLISHED",
      title: `New event from ${organizer?.name ?? "an organizer you follow"}`,
      message: `${after.name} is now available.`,
      entityType: "Exhibition",
      entityId: after.id,
      actionUrl,
      sourceVersion,
    });
    return;
  }

  const dateChanged = before.startDate?.getTime() !== after.startDate?.getTime() || before.endDate?.getTime() !== after.endDate?.getTime();
  const meaningfulFieldChanged = before.name !== after.name || before.venue !== after.venue || before.city !== after.city;

  if (dateChanged) {
    await generateFollowerNotifications({
      organizerId: after.organizerId,
      type: "EVENT_DATE_CHANGED",
      title: `${after.name}: date changed`,
      message: "The event date has been updated — check the new schedule.",
      entityType: "Exhibition",
      entityId: after.id,
      actionUrl,
      sourceVersion,
    });
  }
  if (meaningfulFieldChanged) {
    await generateFollowerNotifications({
      organizerId: after.organizerId,
      type: "EVENT_UPDATED",
      title: `${after.name}: details updated`,
      message: "This event's details have changed.",
      entityType: "Exhibition",
      entityId: after.id,
      actionUrl,
      sourceVersion,
    });
  }
}

router.delete("/:id", exhibitionMutationRateLimit, async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "exhibition:delete");
  const existing = organizerIds.length
    ? await prisma.exhibition.findFirst({
        where: {
          id: req.params.id,
          organizerId: { in: organizerIds },
          OR: [{ eventId: null }, { event: { archivedAt: null } }],
        },
      })
    : null;
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  // Deleting cascades the exhibition's bookings and applications away, and the
  // payments would lose what they paid for. Anything sold or applied for is
  // kept: the exhibition is archived instead.
  const blockers = await exhibitionDeleteBlockers(existing.id, existing.eventId);
  if (blockers.length > 0) {
    const archiveBlocked = existing.eventId ? await archiveBlocker(existing.eventId) : null;
    return res.status(409).json({
      error: archiveBlocked ?? `This exhibition has ${blockers.join(", ")}, so it can't be deleted. Archive it instead: everything is kept and you can restore it later.`,
      blockers,
      canArchive: Boolean(existing.eventId) && !archiveBlocked,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.exhibition.delete({ where: { id: existing.id } });
    // The linked event would otherwise stay behind on its own, still public if it was published.
    if (existing.eventId) await tx.event.update({ where: { id: existing.eventId }, data: { archivedAt: new Date() } });
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibition.deleted",
    entityType: "Exhibition",
    entityId: existing.id,
    metadata: { name: existing.name, statusAtDeletion: existing.status },
  });
  res.status(204).end();
});

// Archiving hides the exhibition from the organizer's list and from visitors, and
// keeps every booking, order and payment. It is the linked event that is archived.
router.post("/:id/archive", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibition:delete");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  if (!existing.eventId) return res.status(409).json({ error: "This exhibition can't be archived yet. Try again in a few minutes." });
  const blocked = await archiveBlocker(existing.eventId);
  if (blocked) return res.status(409).json({ error: blocked, code: "EVENT_HAS_HOLDERS" });

  await prisma.event.update({ where: { id: existing.eventId }, data: { archivedAt: new Date() } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibition.archived",
    entityType: "Exhibition",
    entityId: existing.id,
    metadata: { name: existing.name, eventId: existing.eventId },
  });
  res.status(204).end();
});

router.post("/:id/restore", exhibitionMutationRateLimit, async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "exhibition:delete");
  const existing = organizerIds.length
    ? await prisma.exhibition.findFirst({
        where: { id: req.params.id, organizerId: { in: organizerIds }, event: { archivedAt: { not: null } } },
      })
    : null;
  if (!existing || !existing.eventId) return res.status(404).json({ error: "Archived exhibition not found" });

  await prisma.event.update({ where: { id: existing.eventId }, data: { archivedAt: null } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibition.restored",
    entityType: "Exhibition",
    entityId: existing.id,
    metadata: { name: existing.name, eventId: existing.eventId },
  });
  res.status(204).end();
});

router.post("/:id/duplicate", exhibitionMutationRateLimit, async (req, res) => {
  // A copy is a new exhibition, so the platform switch for new exhibitions applies.
  if (!(await isExhibitionCreationAllowed())) {
    return res.status(403).json({ error: "New exhibition creation is temporarily disabled." });
  }
  const organizerIds = await organizerIdsWithPermission(req.user!, "exhibition:create");
  const existing = organizerIds.length
    ? await prisma.exhibition.findFirst({
        where: {
          id: req.params.id,
          organizerId: { in: organizerIds },
          OR: [{ eventId: null }, { event: { archivedAt: null } }],
        },
        include: { ticketTypes: true, stalls: true, event: { select: { id: true, venueId: true } } },
      })
    : null;
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  try {
    let trialFirstExhibition = false;
    const copy = await prisma.$transaction(async (tx) => {
      await lockOrganizerForEntitlement(tx, existing.organizerId);
      const { wasTrialFirstExhibition } = await assertCanCreateExhibition(tx, existing.organizerId);
      trialFirstExhibition = wasTrialFirstExhibition;
      if (existing.stalls.length > 0) await assertCanCreateStall(tx, existing.organizerId, existing.stalls.length);

      return copyExhibitionInTx(tx, existing, {
        ownerId: req.user!.id,
        name: `${existing.name} (Copy)`,
        startDate: existing.startDate,
        endDate: existing.endDate,
        city: existing.city,
      });
    });
    if (trialFirstExhibition) await logTrialConsumed(existing.organizerId, req.user!.id, copy.id);
    res.status(201).json({ exhibition: copy });
  } catch (err) {
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(existing.organizerId, req.user!.id, err);
      return sendEntitlementError(res, err, { organizerId: existing.organizerId });
    }
    throw err;
  }
});

router.post("/:id/cover", requireManagedExhibitionBeforeUpload, exhibitionMutationRateLimit, handleUpload(uploadCover, "cover"), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  // The upload middleware persists the object before the exhibition row is updated.
  // Keep a canonical storage reference so cleanup works for local and object storage.
  const storedReference = privateStoredFileReference("exhibition-covers", req.file.filename);
  let exhibition;
  try {
    const existing = await loadManaged(req.params.id, req.user);
    if (!existing) {
      await deleteStoredFile(storedReference);
      return res.status(404).json({ error: "Exhibition not found" });
    }

    const coverImageUrl = fileUrl(req, "exhibition-covers", req.file.filename);
    exhibition = await prisma.exhibition.update({ where: { id: existing.id }, data: { coverImageUrl } });
  } catch (error) {
    await deleteStoredFile(storedReference);
    return next(error);
  }
  // Persistence succeeded; do not delete the asset for failures in later response handling.
  res.json({ exhibition });
});

router.post("/:id/floor-plan", requireManagedExhibitionBeforeUpload, exhibitionMutationRateLimit, handleUpload(uploadFloorPlan, "floorPlan"), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const storedReference = privateStoredFileReference("floor-plans", req.file.filename);
  let exhibition;
  try {
    const existing = await loadManaged(req.params.id, req.user);
    if (!existing) {
      await deleteStoredFile(storedReference);
      return res.status(404).json({ error: "Exhibition not found" });
    }

    const floorPlanUrl = fileUrl(req, "floor-plans", req.file.filename);
    exhibition = await prisma.exhibition.update({ where: { id: existing.id }, data: { floorPlanUrl } });
  } catch (error) {
    await deleteStoredFile(storedReference);
    return next(error);
  }
  // Persistence succeeded; do not delete the asset for failures in later response handling.
  res.json({ exhibition });
});

/** Several stalls of the same kind can be added at once; they are numbered here, so a code only fits a single one. */
const newStallsInput = stallInput
  .extend({ quantity: z.number().int().min(1).max(200, "Add at most 200 stalls at a time").default(1) })
  .refine((input) => input.quantity === 1 || !input.code?.trim(), "Leave the code empty when you add several stalls. They are numbered for you.");

// -------- Ticket types --------

router.post("/:id/tickets", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "ticketType:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const parsed = ticketInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const windowError = saleWindowError(parsed.data.saleStartsAt, parsed.data.saleEndsAt);
  if (windowError) return res.status(400).json({ error: windowError });

  const ticket = await prisma.$transaction(async (tx) => {
    if (existing.eventId) {
      await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${existing.eventId} FOR UPDATE`;
    }
    const created = await tx.ticketType.create({ data: { ...parsed.data, exhibitionId: existing.id } });
    if (existing.eventId) await syncLegacyTicketTypeToEventTicketType(tx, existing.eventId, created.id);
    return created;
  });
  await notifyIfTicketsNowAvailable(existing, false, ticket);
  res.status(201).json({ ticket });
});

router.put("/:id/tickets/:ticketId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "ticketType:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const parsed = ticketInput.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const result = await prisma.$transaction(async (tx) => {
    if (existing.eventId) {
      await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${existing.eventId} FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT "id" FROM "ticket_types" WHERE "id" = ${req.params.ticketId} AND "exhibitionId" = ${existing.id} FOR UPDATE`;
    const before = await tx.ticketType.findUnique({ where: { id: req.params.ticketId, exhibitionId: existing.id } });
    if (!before) return { kind: "not_found" as const };
    // Checked against what is already saved, so changing one end can't cross the other.
    const windowError = saleWindowError(
      parsed.data.saleStartsAt === undefined ? before.saleStartsAt : parsed.data.saleStartsAt,
      parsed.data.saleEndsAt === undefined ? before.saleEndsAt : parsed.data.saleEndsAt,
    );
    if (windowError) return { kind: "bad_window" as const, message: windowError };
    // Tickets already sold can't be taken back by lowering the quantity.
    if (parsed.data.quantity !== undefined && parsed.data.quantity < before.quantity) {
      const sold = await exhibitionTicketTypeSold(before.id);
      if (parsed.data.quantity < sold) return { kind: "below_sold" as const, sold };
    }
    const ticket = await tx.ticketType.update({
      where: { id: req.params.ticketId, exhibitionId: existing.id },
      data: parsed.data,
    });
    if (existing.eventId) await syncLegacyTicketTypeToEventTicketType(tx, existing.eventId, ticket.id);
    return { kind: "ok" as const, before, ticket };
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Ticket type not found" });
  if (result.kind === "bad_window") return res.status(400).json({ error: result.message });
  if (result.kind === "below_sold") {
    return res.status(409).json({
      error: `${result.sold} ${result.sold === 1 ? "ticket is" : "tickets are"} already sold, so the quantity can't go below ${result.sold}.`,
      code: "QUANTITY_BELOW_SOLD",
      sold: result.sold,
    });
  }
  const { before, ticket } = result;
  const wasAvailable = before ? isTicketAvailable(before) : false;
  await notifyIfTicketsNowAvailable(existing, wasAvailable, ticket);
  res.json({ ticket });
});

/** On sale right now: has stock, is not hidden and is inside its sale window. */
function isTicketAvailable(ticket: { quantity: number; visible: boolean; saleStartsAt: Date | null; saleEndsAt: Date | null }, now = new Date()) {
  return ticket.quantity > 0 && ticket.visible && isWithinSaleWindow({ ...ticket, status: "ACTIVE" }, now.getTime());
}

// Phase 22.3 — EVENT_TICKETS_AVAILABLE fires only on the true
// unavailable->available transition for a live+public event, never on
// every ticket edit (e.g. a price change on an already-available ticket
// type is not notification-worthy).
async function notifyIfTicketsNowAvailable(
  exhibition: { id: string; organizerId: string; name: string; status: string; visibility: string },
  wasAvailable: boolean,
  ticket: { id: string; quantity: number; visible: boolean; updatedAt: Date; saleStartsAt: Date | null; saleEndsAt: Date | null }
) {
  const isLivePublic = exhibition.status === "live" && exhibition.visibility === "public";
  const isAvailable = isTicketAvailable(ticket);
  if (!isLivePublic || wasAvailable || !isAvailable) return;

  await generateFollowerNotifications({
    organizerId: exhibition.organizerId,
    type: "EVENT_TICKETS_AVAILABLE",
    title: `Tickets available: ${exhibition.name}`,
    message: "Tickets are now available — grab yours before they sell out.",
    entityType: "TicketType",
    entityId: ticket.id,
    actionUrl: `/exhibition/${exhibition.id}`,
    sourceVersion: ticket.updatedAt.toISOString(),
  });
}

router.delete("/:id/tickets/:ticketId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "ticketType:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  // A ticket type with reservations or issued tickets on its Event ticket type
  // is not deleted; the organizer edits it in place (PUT) or hides it instead.
  try {
    await prisma.$transaction(async (tx) => {
      if (existing.eventId) {
        await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${existing.eventId} FOR UPDATE`;
      }
      await tx.$queryRaw`SELECT "id" FROM "ticket_types" WHERE "id" = ${req.params.ticketId} AND "exhibitionId" = ${existing.id} FOR UPDATE`;

      const mapped = await tx.eventTicketType.findUnique({
        where: { legacyTicketTypeId: req.params.ticketId },
        select: { id: true, _count: { select: { reservations: true, tickets: true } } },
      });
      if (mapped && (mapped._count.reservations > 0 || mapped._count.tickets > 0)) {
        throw new Error("EVENT_TICKET_TYPE_HAS_ORDERS");
      }

      if (mapped) await tx.eventTicketType.delete({ where: { id: mapped.id } });
      await tx.ticketType.delete({ where: { id: req.params.ticketId, exhibitionId: existing.id } });

      if (existing.eventId) {
        const remainingTicketTypes = await tx.ticketType.findMany({
          where: { exhibitionId: existing.id },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { id: true },
        });
        for (const remaining of remainingTicketTypes) {
          await syncLegacyTicketTypeToEventTicketType(tx, existing.eventId, remaining.id);
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === "EVENT_TICKET_TYPE_HAS_ORDERS") {
      return res.status(409).json({ error: "Cannot delete a ticket type that has Event reservations or issued tickets. Edit it instead, or hide it by setting visible to false." });
    }
    throw error;
  }
  res.status(204).end();
});

// -------- Stall payment plan: a deposit now, the rest on set dates --------
const planExhibition = (id: string) => prisma.exhibition.findUniqueOrThrow({ where: { id }, select: { startDate: true, event: { select: { startDate: true, timezone: true } } } });
const startsOnDay = ({ startDate, event }: Awaited<ReturnType<typeof planExhibition>>) => {
  const starts = event?.startDate ?? startDate;
  return starts ? planToday(starts, event?.timezone) : null;
};

router.get("/:id/payment-plan", async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const [available, plan, dates, seesPayments] = await Promise.all([
    stallPlansSwitchedOn(),
    prisma.stallPaymentPlan.findUnique({ where: { exhibitionId: existing.id } }),
    planExhibition(existing.id),
    loadWithPermission(existing.id, req.user, "payment:view"),
  ]);
  const instalments = plan ? parseInstalments(plan.instalments) : [];
  const startsOn = startsOnDay(dates);
  const today = planToday(new Date(), dates.event?.timezone);
  const schedules = seesPayments
    ? await prisma.stallPaymentSchedule.findMany({
        where: { status: { in: ["ACTIVE", "COMPLETED", "RELEASED"] }, stall: { is: { exhibitionId: existing.id } } },
        orderBy: { createdAt: "desc" }, take: 1000,
        select: { ...STALL_SCHEDULE_SELECT, stall: { select: { code: true } }, participation: { select: { business: { select: { companyName: true } } } } },
      })
    : [];
  res.json({
    available,
    startsOn,
    today,
    plan: plan ? { enabled: plan.enabled, depositPercent: plan.depositPercent, instalments, missedRule: plan.missedRule, graceDays: plan.graceDays } : null,
    /** Why exhibitors are not offered the plan although it is on, for example after the event moved. */
    problem: plan?.enabled && instalments.length > 0
      ? planDatesProblem({ ...plan, instalments }, startsOn) ?? (instalments.every((part) => part.dueOn <= today) ? "Every payment date has passed, so exhibitors now pay the full price at once." : null)
      : null,
    schedules: schedules.map(({ stall, participation, ...schedule }) => ({ ...stallScheduleView(schedule, today), stallCode: stall.code, companyName: participation.business.companyName })),
  });
});

router.put("/:id/payment-plan", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = stallPlanInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (parsed.data.enabled) {
    if (!(await stallPlansSwitchedOn())) return res.status(409).json({ error: "Payment plans are not switched on for ExhibitTix yet.", code: "PLANS_OFF" });
    const dates = await planExhibition(existing.id);
    const today = planToday(new Date(), dates.event?.timezone);
    const problem = planDatesProblem(parsed.data, startsOnDay(dates)) ?? (parsed.data.instalments[0].dueOn <= today ? "The first payment date must be after today." : null);
    if (problem) return res.status(400).json({ error: problem });
  }
  const plan = await prisma.stallPaymentPlan.upsert({ where: { exhibitionId: existing.id }, create: { exhibitionId: existing.id, ...parsed.data }, update: parsed.data });
  await logAudit({ actorUserId: req.user!.id, action: "stall_payment_plan.saved", entityType: "Exhibition", entityId: existing.id, metadata: { organizerId: existing.organizerId, ...parsed.data } });
  res.json({ plan: { ...parsed.data, exhibitionId: plan.exhibitionId } });
});

/** Gives one exhibitor another date for a part they have not paid. Reminders and extra days start again from it. */
router.patch("/:id/payment-plans/:scheduleId/instalments/:instalmentId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "payment:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = z.object({ dueOn: stallPlanDate }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { dueOn } = parsed.data;
  const dates = await planExhibition(existing.id);
  if (dueOn < planToday(new Date(), dates.event?.timezone)) return res.status(400).json({ error: "Choose today or a later date." });
  const result = await prisma.$transaction(async (tx) => {
    const part = await lockSchedule(tx, req.params.instalmentId);
    const inside = part && part.scheduleId === req.params.scheduleId && (await tx.stall.count({ where: { id: part.schedule.stallId, exhibitionId: existing.id } })) === 1;
    if (!inside) return { status: 404, error: "Payment not found" };
    if (part.status !== "DUE" || part.schedule.status !== "ACTIVE") return { status: 409, error: "Only a payment that is still due can get another date." };
    const problem = planDatesProblem({ instalments: [{ percent: 1, dueOn }], missedRule: part.schedule.missedRule, graceDays: part.schedule.graceDays }, startsOnDay(dates));
    if (problem) return { status: 400, error: problem };
    const next = await tx.stallInstalment.findFirst({ where: { scheduleId: part.scheduleId, number: part.number + 1 }, select: { dueOn: true } });
    if (next && dayKey(next.dueOn) <= dueOn) return { status: 400, error: "Choose a date before the next payment's date." };
    await tx.stallInstalment.update({ where: { id: part.id }, data: { dueOn: new Date(`${dueOn}T00:00:00Z`), missedNoticeAt: null } });
    return { before: dayKey(part.dueOn), participationId: part.schedule.participationId };
  });
  if ("error" in result) return res.status(result.status!).json({ error: result.error });
  await logAudit({ actorUserId: req.user!.id, action: "stall_payment_plan.date_moved", entityType: "ExhibitionExhibitor", entityId: result.participationId!, metadata: { exhibitionId: existing.id, instalmentId: req.params.instalmentId, from: result.before!, to: dueOn } });
  res.json({ dueOn });
});

// -------- Optional exhibitor booking add-ons (EXH-03A) --------
const exhibitionAddOnInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  price: z.number().finite().nonnegative().max(99999999.99),
  maxQuantityPerBooking: z.number().int().min(1).max(50).default(1),
  availableFrom: z.string().datetime().nullable().optional(),
  availableUntil: z.string().datetime().nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).default(0),
});

const exhibitionAddOnUpdateInput = exhibitionAddOnInput.partial().extend({ status: z.enum(["active", "inactive"]).optional() }).strict();

function validateAddOnAvailability(from: Date | null, until: Date | null): boolean {
  return !from || !until || from.getTime() <= until.getTime();
}

router.get("/:id/add-ons", async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const includeArchived = req.query.includeArchived === "true";
  const addOns = await prisma.exhibitionAddOn.findMany({
    where: { exhibitionId: existing.id, ...(includeArchived ? {} : { archivedAt: null }) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return res.json({ addOns });
});

router.post("/:id/add-ons", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = exhibitionAddOnInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const from = parsed.data.availableFrom ? new Date(parsed.data.availableFrom) : null;
  const until = parsed.data.availableUntil ? new Date(parsed.data.availableUntil) : null;
  if (!validateAddOnAvailability(from, until)) return res.status(400).json({ error: "Availability end must be on or after availability start." });
  const addOn = await prisma.exhibitionAddOn.create({
    data: {
      exhibitionId: existing.id,
      name: parsed.data.name,
      description: parsed.data.description?.trim() || null,
      price: new Prisma.Decimal(parsed.data.price.toFixed(2)),
      maxQuantityPerBooking: parsed.data.maxQuantityPerBooking,
      availableFrom: from,
      availableUntil: until,
      sortOrder: parsed.data.sortOrder,
    },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibition_add_on.created",
    entityType: "ExhibitionAddOn",
    entityId: addOn.id,
    metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, price: String(addOn.price) },
  });
  return res.status(201).json({ addOn });
});

router.patch("/:id/add-ons/:addOnId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = exhibitionAddOnUpdateInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const patch = parsed.data;
  if (Object.keys(patch).length === 0) return res.status(400).json({ error: "No changes provided" });
  const current = await prisma.exhibitionAddOn.findFirst({
    where: { id: req.params.addOnId, exhibitionId: existing.id, archivedAt: null },
  });
  if (!current) return res.status(404).json({ error: "Add-on not found" });
  const from = patch.availableFrom === undefined ? current.availableFrom : patch.availableFrom ? new Date(patch.availableFrom) : null;
  const until = patch.availableUntil === undefined ? current.availableUntil : patch.availableUntil ? new Date(patch.availableUntil) : null;
  if (!validateAddOnAvailability(from, until)) return res.status(400).json({ error: "Availability end must be on or after availability start." });
  const data: Prisma.ExhibitionAddOnUpdateInput = {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.description !== undefined ? { description: patch.description?.trim() || null } : {}),
    ...(patch.price !== undefined ? { price: new Prisma.Decimal(patch.price.toFixed(2)) } : {}),
    ...(patch.maxQuantityPerBooking !== undefined ? { maxQuantityPerBooking: patch.maxQuantityPerBooking } : {}),
    ...(patch.availableFrom !== undefined ? { availableFrom: from } : {}),
    ...(patch.availableUntil !== undefined ? { availableUntil: until } : {}),
    ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
  };
  const updated = await prisma.exhibitionAddOn.updateMany({
    where: { id: current.id, exhibitionId: existing.id, archivedAt: null, updatedAt: current.updatedAt },
    data,
  });
  if (updated.count === 0) return res.status(409).json({ error: "This add-on changed while you were editing it. Refresh and try again." });
  const addOn = await prisma.exhibitionAddOn.findUniqueOrThrow({ where: { id: current.id } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibition_add_on.updated",
    entityType: "ExhibitionAddOn",
    entityId: addOn.id,
    metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, fields: Object.keys(patch) },
  });
  return res.json({ addOn });
});

router.delete("/:id/add-ons/:addOnId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const result = await prisma.exhibitionAddOn.updateMany({
    where: { id: req.params.addOnId, exhibitionId: existing.id, archivedAt: null },
    data: { status: "inactive", archivedAt: new Date() },
  });
  if (result.count === 0) return res.status(404).json({ error: "Active add-on not found" });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibition_add_on.archived",
    entityType: "ExhibitionAddOn",
    entityId: req.params.addOnId,
    metadata: { exhibitionId: existing.id, organizerId: existing.organizerId },
  });
  return res.status(204).end();
});

router.post("/:id/add-ons/:addOnId/restore", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const result = await prisma.exhibitionAddOn.updateMany({
    where: { id: req.params.addOnId, exhibitionId: existing.id, archivedAt: { not: null } },
    data: { status: "active", archivedAt: null },
  });
  if (result.count === 0) return res.status(404).json({ error: "Archived add-on not found" });
  const addOn = await prisma.exhibitionAddOn.findUniqueOrThrow({ where: { id: req.params.addOnId } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibition_add_on.restored",
    entityType: "ExhibitionAddOn",
    entityId: addOn.id,
    metadata: { exhibitionId: existing.id, organizerId: existing.organizerId },
  });
  return res.json({ addOn });
});

// -------- Stalls --------

class DuplicateStallCodeError extends Error {
  constructor(code: string) {
    super(`Another stall in this exhibition already uses the code "${code}".`);
  }
}

// One exhibition's stalls for the organizer's Stalls page. Expired reservations are released
// first, so a stall whose hour ran out reads as available, not reserved. Sorted by code the way
// people count (A-2 before A-10).
router.get("/:id/stalls", async (req, res) => {
  const exhibition = await loadWithPermission(req.params.id, req.user, "exhibition:view");
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });
  await releaseExpiredReservations(exhibition.id);
  const stalls = await prisma.stall.findMany({
    where: { exhibitionId: exhibition.id },
    include: {
      exhibitionExhibitor: { select: { status: true, business: { select: { companyName: true } } } },
      heldFor: { select: { business: { select: { companyName: true } } } },
    },
  });
  stalls.sort((a, b) => compareStallCodes(a.code, b.code) || a.createdAt.getTime() - b.createdAt.getTime());
  res.json({
    stalls: stalls.map(({ exhibitionExhibitor, heldFor, ...stall }) => {
      const reserved = stall.status === "reserved";
      const paying = exhibitionExhibitor?.status === "payment_pending";
      return {
        ...stall,
        buyerName: stall.buyerName ?? exhibitionExhibitor?.business.companyName ?? null,
        heldForName: holdIsActive(stall) ? (heldFor?.business.companyName ?? "An exhibitor") : null,
        holdActive: holdIsActive(stall),
        // Who a reserved stall is waiting on, and whether the clock is still running:
        // once they start paying, the reservation no longer lapses after the hour.
        reservation: reserved
          ? {
              forName: exhibitionExhibitor?.business.companyName ?? stall.buyerName ?? null,
              paymentStarted: paying,
              expiresAt: !paying && stall.reservedAt ? new Date(stall.reservedAt.getTime() + RESERVATION_EXPIRY_MS) : null,
            }
          : null,
      };
    }),
  });
});

router.post("/:id/stalls", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const parsed = newStallsInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { quantity, ...input } = parsed.data;
  const data = {
    ...input,
    code: normalizeStallCode(input.code),
    ...(parsed.data.zone !== undefined ? { zone: normalizeZone(parsed.data.zone) } : {}),
    ...(parsed.data.features !== undefined ? { features: normalizeStallFeatures(parsed.data.features) } : {}),
    ...(parsed.data.note !== undefined ? { note: normalizeStallNote(parsed.data.note) } : {}),
  };

  try {
    const stalls = await prisma.$transaction(async (tx) => {
      // The organizer-level lock serialises stall creation per organizer, which
      // also makes the duplicate-code check below race-safe.
      await lockOrganizerForEntitlement(tx, existing.organizerId);
      await assertCanCreateStall(tx, existing.organizerId, quantity);
      const codes = await tx.stall.findMany({ where: { exhibitionId: existing.id }, select: { code: true } });
      const existingCodes = codes.map((c) => c.code);
      if (data.code && isDuplicateStallCode(existingCodes, data.code)) throw new DuplicateStallCodeError(data.code);
      const numbered = assignDefaultStallCodes(Array.from({ length: quantity }, () => ({ ...data })), existingCodes);
      return tx.stall.createManyAndReturn({ data: numbered.map((stall) => ({ ...stall, exhibitionId: existing.id })) });
    });
    const [stall] = stalls;
    await logAudit({
      actorUserId: req.user!.id,
      action: "stall.created",
      entityType: "Stall",
      entityId: stall.id,
      metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, code: stall.code, price: String(stall.price), ...(quantity > 1 ? { quantity, codes: stalls.map((one) => one.code) } : {}) },
    });
    res.status(201).json({ stall, stalls });
  } catch (err) {
    if (err instanceof DuplicateStallCodeError) return res.status(409).json({ error: err.message });
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(existing.organizerId, req.user!.id, err);
      return sendEntitlementError(res, err, { organizerId: existing.organizerId });
    }
    throw err;
  }
});

// Organizer edits never change a stall's booking state. status / buyerName /
// buyerEmail are owned by the booking + payment workflow (reserve, pay, expire,
// refund); letting an organizer PUT them would allow re-opening a paid stall.
const stallUpdateInput = stallInput.partial().strict();
const STALL_WORKFLOW_FIELDS = ["status", "buyerName", "buyerEmail", "exhibitionExhibitorId", "reservedAt"];

router.put("/:id/stalls/:stallId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const body = (req.body ?? {}) as Record<string, unknown>;
  if (STALL_WORKFLOW_FIELDS.some((k) => k in body)) {
    return res.status(400).json({ error: "Stall status and buyer details are managed by the booking workflow and cannot be edited here." });
  }
  const parsed = stallUpdateInput.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const patchKeys = Object.keys(parsed.data).filter((k) => (parsed.data as Record<string, unknown>)[k] !== undefined);
  if (patchKeys.length === 0) return res.status(400).json({ error: "No changes provided" });
  const patch = {
    ...parsed.data,
    ...(parsed.data.code !== undefined ? { code: normalizeStallCode(parsed.data.code) ?? null } : {}),
    ...(parsed.data.zone !== undefined ? { zone: normalizeZone(parsed.data.zone) } : {}),
    ...(parsed.data.features !== undefined ? { features: normalizeStallFeatures(parsed.data.features) } : {}),
    ...(parsed.data.note !== undefined ? { note: normalizeStallNote(parsed.data.note) } : {}),
  };

  const stall = await prisma.stall.findFirst({
    where: { id: req.params.stallId, exhibitionId: existing.id },
    select: { id: true, status: true, exhibitionExhibitorId: true, _count: { select: { bookings: true } } },
  });
  if (!stall) return res.status(404).json({ error: "Stall not found" });

  const block = stallEditBlock(
    { status: stall.status, bookingCount: stall._count.bookings, hasExhibitor: stall.exhibitionExhibitorId !== null },
    patchKeys,
  );
  if (block) return res.status(409).json({ error: block });

  try {
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof patch.code === "string") {
        await lockOrganizerForEntitlement(tx, existing.organizerId);
        const others = await tx.stall.findMany({ where: { exhibitionId: existing.id, id: { not: stall.id } }, select: { code: true } });
        if (isDuplicateStallCode(others.map((c) => c.code), patch.code)) throw new DuplicateStallCodeError(patch.code);
      }
      // Commercial edits are guarded atomically: the row must still be a free,
      // unassigned stall at write time, not just when it was read above.
      const touchesCommercial = patchKeys.some((k) => (COMMERCIAL_STALL_FIELDS as readonly string[]).includes(k));
      const result = await tx.stall.updateMany({
        where: {
          id: stall.id,
          exhibitionId: existing.id,
          ...(touchesCommercial ? { status: "available" as const, exhibitionExhibitorId: null, bookings: { none: {} } } : {}),
        },
        data: patch,
      });
      if (result.count === 0) return null;
      return tx.stall.findUniqueOrThrow({ where: { id: stall.id } });
    });
    if (!updated) return res.status(409).json({ error: "This stall changed while you were editing it. Refresh and try again." });
    await logAudit({
      actorUserId: req.user!.id,
      action: "stall.updated",
      entityType: "Stall",
      entityId: updated.id,
      metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, fields: patchKeys },
    });
    res.json({ stall: updated });
  } catch (err) {
    if (err instanceof DuplicateStallCodeError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

router.delete("/:id/stalls/:stallId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const stall = await prisma.stall.findFirst({
    where: { id: req.params.stallId, exhibitionId: existing.id },
    select: {
      id: true,
      code: true,
      status: true,
      exhibitionExhibitorId: true,
      _count: { select: { bookings: true } },
      floorPlanObjects: { where: { floorPlan: { status: "published" } }, select: { id: true }, take: 1 },
    },
  });
  if (!stall) return res.status(404).json({ error: "Stall not found" });

  const block = stallDeleteBlock({
    status: stall.status,
    bookingCount: stall._count.bookings,
    hasExhibitor: stall.exhibitionExhibitorId !== null,
    inPublishedFloorPlan: stall.floorPlanObjects.length > 0,
  });
  if (block) return res.status(409).json({ error: block });

  // StallBooking and FloorPlanObject cascade on delete, so the guard is repeated
  // inside the DELETE itself: if a booking or reservation lands between the
  // checks above and this statement, nothing is deleted.
  const { count } = await prisma.stall.deleteMany({
    where: {
      id: stall.id,
      exhibitionId: existing.id,
      status: "available",
      exhibitionExhibitorId: null,
      bookings: { none: {} },
      floorPlanObjects: { none: { floorPlan: { status: "published" } } },
    },
  });
  if (count === 0) return res.status(409).json({ error: "This stall changed while you were deleting it. Refresh and try again." });

  await logAudit({
    actorUserId: req.user!.id,
    action: "stall.deleted",
    entityType: "Stall",
    entityId: stall.id,
    metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, code: stall.code },
  });
  res.status(204).end();
});

// -------- Bulk stall operations --------
//
// Both reuse the single-stall rules per stall: price, type and size only change on a free, never-booked
// stall; deletion never touches a stall with booking history, an exhibitor, or a place on a published plan.
// Stalls that do not qualify are skipped and reported, the rest are still applied.

const stallIdList = z.array(z.string().trim().min(1).max(128)).min(1).max(MAX_BULK_STALLS);

const bulkStallUpdateInput = z
  .object({
    stallIds: stallIdList,
    set: z
      .object({
        price: z.number().nonnegative().max(100000000).optional(),
        stallType: z.enum(["premium", "standard", "basic", "corner", "island"]).optional(),
        size: z.string().trim().max(40).nullable().optional(),
        zone: z.string().max(60).nullable().optional(),
      })
      .strict()
      .optional(),
    /** Raises (positive) or lowers (negative) each stall's own price by this many percent. */
    adjustPricePercent: z.number().min(MIN_PRICE_ADJUST_PERCENT).max(MAX_PRICE_ADJUST_PERCENT).optional(),
  })
  .strict()
  .refine((v) => Object.values(v.set ?? {}).some((x) => x !== undefined) || v.adjustPricePercent !== undefined, { message: "Choose something to change." })
  .refine((v) => !(v.set?.price !== undefined && v.adjustPricePercent !== undefined), { message: "Set a price or adjust it by a percentage, not both." });

interface BulkSkip {
  id: string;
  code: string | null;
  reason: string;
}

router.patch("/:id/stalls/bulk", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = bulkStallUpdateInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const { set = {}, adjustPricePercent } = parsed.data;
  const ids = Array.from(new Set(parsed.data.stallIds));
  const commercialKeys = [
    ...(set.price !== undefined || adjustPricePercent !== undefined ? ["price"] : []),
    ...(set.stallType !== undefined ? ["stallType"] : []),
    ...(set.size !== undefined ? ["size"] : []),
  ];
  const touchesCommercial = commercialKeys.length > 0;

  const outcome = await prisma.$transaction(async (tx) => {
    const rows = await tx.stall.findMany({
      where: { id: { in: ids }, exhibitionId: existing.id },
      select: { id: true, code: true, status: true, price: true, exhibitionExhibitorId: true, _count: { select: { bookings: true } } },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const skipped: BulkSkip[] = [];
    let updated = 0;
    for (const id of ids) {
      const row = byId.get(id);
      if (!row) {
        skipped.push({ id, code: null, reason: "Stall not found in this exhibition." });
        continue;
      }
      const block = stallEditBlock({ status: row.status, bookingCount: row._count.bookings, hasExhibitor: row.exhibitionExhibitorId !== null }, commercialKeys);
      if (block) {
        skipped.push({ id, code: row.code, reason: "Booked or reserved stalls keep their price, type and size." });
        continue;
      }
      const data: Prisma.StallUpdateManyMutationInput = {};
      if (set.price !== undefined) data.price = set.price;
      if (adjustPricePercent !== undefined) data.price = adjustedPrice(Number(row.price), adjustPricePercent);
      if (set.stallType !== undefined) data.stallType = set.stallType;
      if (set.size !== undefined) data.size = set.size === null || set.size === "" ? null : set.size;
      if (set.zone !== undefined) data.zone = normalizeZone(set.zone);
      // Guarded again inside the write, so a booking that lands meanwhile is never overwritten.
      const result = await tx.stall.updateMany({
        where: {
          id,
          exhibitionId: existing.id,
          ...(touchesCommercial ? { status: "available" as const, exhibitionExhibitorId: null, bookings: { none: {} } } : {}),
        },
        data,
      });
      if (result.count === 0) skipped.push({ id, code: row.code, reason: "This stall changed while you were editing. Refresh and try again." });
      else updated += 1;
    }
    return { updated, skipped };
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: "stall.bulk_updated",
    entityType: "Exhibition",
    entityId: existing.id,
    metadata: {
      exhibitionId: existing.id,
      organizerId: existing.organizerId,
      requested: ids.length,
      updated: outcome.updated,
      skipped: outcome.skipped.length,
      fields: [...Object.keys(set).filter((k) => (set as Record<string, unknown>)[k] !== undefined), ...(adjustPricePercent !== undefined ? ["adjustPricePercent"] : [])],
    },
  });
  return res.json(outcome);
});

const bulkStallDeleteInput = z.object({ stallIds: stallIdList }).strict();

router.post("/:id/stalls/bulk-delete", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = bulkStallDeleteInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const ids = Array.from(new Set(parsed.data.stallIds));

  const rows = await prisma.stall.findMany({
    where: { id: { in: ids }, exhibitionId: existing.id },
    select: {
      id: true,
      code: true,
      status: true,
      exhibitionExhibitorId: true,
      _count: { select: { bookings: true } },
      floorPlanObjects: { where: { floorPlan: { status: "published" } }, select: { id: true }, take: 1 },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const skipped: BulkSkip[] = [];
  const eligible: typeof rows = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      skipped.push({ id, code: null, reason: "Stall not found in this exhibition." });
      continue;
    }
    const block = stallDeleteBlock({
      status: row.status,
      bookingCount: row._count.bookings,
      hasExhibitor: row.exhibitionExhibitorId !== null,
      inPublishedFloorPlan: row.floorPlanObjects.length > 0,
    });
    if (block) skipped.push({ id, code: row.code, reason: block });
    else eligible.push(row);
  }

  // One guarded statement: bookings and plan objects cascade on delete, so anything that became
  // booked, assigned or published since the checks above is left alone.
  const deletable = eligible.map((row) => row.id);
  const { count } = deletable.length
    ? await prisma.stall.deleteMany({
        where: {
          id: { in: deletable },
          exhibitionId: existing.id,
          status: "available",
          exhibitionExhibitorId: null,
          bookings: { none: {} },
          floorPlanObjects: { none: { floorPlan: { status: "published" } } },
        },
      })
    : { count: 0 };
  if (count < eligible.length) {
    const remaining = new Set((await prisma.stall.findMany({ where: { id: { in: deletable } }, select: { id: true } })).map((r) => r.id));
    for (const row of eligible) if (remaining.has(row.id)) skipped.push({ id: row.id, code: row.code, reason: "This stall changed while you were deleting. Refresh and try again." });
  }

  await logAudit({
    actorUserId: req.user!.id,
    action: "stall.bulk_deleted",
    entityType: "Exhibition",
    entityId: existing.id,
    metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, requested: ids.length, deleted: count, skipped: skipped.length, codes: eligible.map((row) => row.code).slice(0, MAX_BULK_STALLS) },
  });
  return res.json({ deleted: count, skipped });
});

// -------- Stall holds --------
//
// An organizer can keep a free stall for one approved exhibitor, optionally until a date. The stall stays
// "available" in the database; reserving it is refused for everyone else while the hold is active, and public
// screens show it as reserved (see stallHolds.ts). The holder's own reservation clears the hold.

const holdInput = z
  .object({
    participationId: z.string().trim().min(1).max(128),
    /** ISO date or date-time the hold ends; omit or null for "until I release it". */
    heldUntil: z.string().trim().min(1).max(40).nullable().optional(),
    note: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

router.put("/:id/stalls/:stallId/hold", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = holdInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  let heldUntil: Date | null = null;
  if (parsed.data.heldUntil) {
    heldUntil = new Date(parsed.data.heldUntil);
    // A bare date means the end of that day, so "until 30 June" includes the 30th.
    if (/^\d{4}-\d{2}-\d{2}$/.test(parsed.data.heldUntil)) heldUntil = new Date(`${parsed.data.heldUntil}T23:59:59.999Z`);
    const problem = holdEndProblem(heldUntil);
    if (problem) return res.status(400).json({ error: problem });
  }

  const stall = await prisma.stall.findFirst({
    where: { id: req.params.stallId, exhibitionId: existing.id },
    select: { id: true, code: true, status: true, exhibitionExhibitorId: true },
  });
  if (!stall) return res.status(404).json({ error: "Stall not found" });
  if (stall.status !== "available" || stall.exhibitionExhibitorId !== null) {
    return res.status(409).json({ error: "Only an available stall can be held." });
  }
  const participation = await prisma.exhibitionExhibitor.findFirst({
    where: { id: parsed.data.participationId, exhibitionId: existing.id },
    select: { id: true, status: true, business: { select: { companyName: true } } },
  });
  if (!participation) return res.status(404).json({ error: "Exhibitor not found for this exhibition" });
  if (participation.status !== "approved") {
    return res.status(409).json({ error: "Only an approved exhibitor can have a stall held. Approve their application first." });
  }

  const result = await prisma.stall.updateMany({
    where: { id: stall.id, exhibitionId: existing.id, status: "available", exhibitionExhibitorId: null },
    data: { heldForId: participation.id, heldUntil, holdNote: parsed.data.note?.trim() || null },
  });
  if (result.count === 0) return res.status(409).json({ error: "This stall changed while you were holding it. Refresh and try again." });

  await logAudit({
    actorUserId: req.user!.id,
    action: "stall.hold_set",
    entityType: "Stall",
    entityId: stall.id,
    metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, code: stall.code, participationId: participation.id, heldUntil: heldUntil?.toISOString() ?? null },
  });
  return res.json({ held: true, heldForName: participation.business.companyName, heldUntil });
});

router.delete("/:id/stalls/:stallId/hold", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "stall:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const stall = await prisma.stall.findFirst({ where: { id: req.params.stallId, exhibitionId: existing.id }, select: { id: true, code: true, heldForId: true } });
  if (!stall) return res.status(404).json({ error: "Stall not found" });
  if (stall.heldForId) {
    await prisma.stall.updateMany({
      where: { id: stall.id, exhibitionId: existing.id },
      data: { heldForId: null, heldUntil: null, holdNote: null },
    });
    await logAudit({
      actorUserId: req.user!.id,
      action: "stall.hold_released",
      entityType: "Stall",
      entityId: stall.id,
      metadata: { exhibitionId: existing.id, organizerId: existing.organizerId, code: stall.code, participationId: stall.heldForId },
    });
  }
  return res.status(204).end();
});

// -------- Exhibition <-> Exhibitor participation (organizer side) --------
//
// The exhibitor applies (see exhibitorParticipations.ts); the organizer's
// only role here is to approve or reject that application, and to update
// the booth number once approved. Organizers do not create participations
// directly — that would recreate the "exhibitor is just assigned to an
// exhibition" shortcut this workflow replaces.

router.get("/:id/exhibitors", async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibitionExhibitor:view");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const participants = await prisma.exhibitionExhibitor.findMany({
    where: { exhibitionId: existing.id },
    // What the organizer needs to judge an application; no bank, tax or owner contact details.
    include: {
      business: { select: { id: true, companyName: true, businessType: true, website: true, logoUrl: true, kycStatus: true } },
      stalls: true,
    },
    orderBy: { createdAt: "asc" },
  });
  res.json({ participants });
});

const reviewApplicationSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  boothNumber: z.string().optional(),
  // Optional reason or instructions for the exhibitor; an empty string means no note.
  reviewNote: z.string().trim().max(500, "Keep the note under 500 characters").optional(),
});

const autoApprovalSchema = z.object({ enabled: z.boolean() }).strict();

/** Organizer opt-in: approve KYC-verified exhibitors automatically when they apply (off by default). */
router.patch("/:id/exhibitor-auto-approval", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibitionExhibitor:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = autoApprovalSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const updated = await prisma.exhibition.update({
    where: { id: existing.id },
    data: { autoApproveVerifiedExhibitors: parsed.data.enabled },
    select: { id: true, autoApproveVerifiedExhibitors: true },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: parsed.data.enabled ? "exhibition.auto_approval_enabled" : "exhibition.auto_approval_disabled",
    entityType: "Exhibition",
    entityId: existing.id,
    metadata: { organizerId: existing.organizerId },
  });
  res.json({ exhibition: updated });
});

router.patch("/:id/exhibitors/:participantId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibitionExhibitor:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const parsed = reviewApplicationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const application = await prisma.exhibitionExhibitor.findFirst({
    where: { id: req.params.participantId, exhibitionId: existing.id },
  });
  if (!application) return res.status(404).json({ error: "Application not found" });
  if (application.status !== "applied") {
    return res.status(400).json({ error: `Cannot review an application that is already ${application.status}` });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Serialize approve/reject against competing reviews and exhibitor/
      // organizer cancellation. The preflight status above is only for a
      // friendly early response; the transition decision is made under lock.
      await tx.$queryRaw`SELECT "id" FROM "exhibition_exhibitors" WHERE "id" = ${application.id} FOR UPDATE`;
      const current = await tx.exhibitionExhibitor.findFirst({
        where: { id: application.id, exhibitionId: existing.id },
        select: { id: true, status: true },
      });
      if (!current) return { kind: "not_found" as const };
      if (current.status !== "applied") return { kind: "already_reviewed" as const, status: current.status };

      // lockOrganizerForEntitlement takes the same organizer-row lock used
      // by organizer membership mutations. Revalidate the caller's current
      // role after acquiring it so a revoked/demoted team member cannot use
      // a stale permission preflight to review an exhibitor application.
      await lockOrganizerForEntitlement(tx, existing.organizerId);
      if (req.user!.platformRole !== "super_admin") {
        const currentMembership = await tx.organizerMembership.findFirst({
          where: {
            organizerId: existing.organizerId,
            userId: req.user!.id,
            status: "active",
            organizer: { suspended: false },
          },
          select: { role: true, customPermissions: true },
        });
        if (!currentMembership || !organizerCan(currentMembership, "exhibitionExhibitor:manage")) {
          return { kind: "forbidden" as const };
        }
      }
      // Only an approval consumes an exhibitor slot — rejecting never does.
      if (parsed.data.status === "approved") await assertCanAddExhibitor(tx, existing.organizerId);
      const updated = await tx.exhibitionExhibitor.updateMany({
        where: { id: current.id, exhibitionId: existing.id, status: "applied" },
        data: { status: parsed.data.status, boothNumber: parsed.data.boothNumber, reviewNote: parsed.data.reviewNote || null },
      });
      if (updated.count !== 1) return { kind: "already_reviewed" as const, status: "changed" };
      const participant = await tx.exhibitionExhibitor.findUniqueOrThrow({ where: { id: current.id } });
      await enqueueExhibitorApplicationReviewed(tx, participant.id, parsed.data.status, req.user!.id, parsed.data.reviewNote || null);
      return { kind: "updated" as const, participant };
    });
    if (result.kind === "not_found") return res.status(404).json({ error: "Application not found" });
    if (result.kind === "forbidden") return res.status(404).json({ error: "Exhibition not found" });
    if (result.kind === "already_reviewed") {
      return res.status(409).json({ error: `This application is no longer awaiting review (current status: ${result.status}). Refresh the applications list.` });
    }
    await logAudit({
      actorUserId: req.user!.id,
      action: `exhibitor_application.${parsed.data.status}`,
      entityType: "ExhibitionExhibitor",
      entityId: result.participant.id,
      metadata: { exhibitionId: existing.id, exhibitorBusinessId: result.participant.exhibitorBusinessId },
    });
    res.json({ participant: result.participant });
  } catch (err) {
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(existing.organizerId, req.user!.id, err);
      return sendEntitlementError(res, err, { organizerId: existing.organizerId });
    }
    throw err;
  }
});

/** The booth designs exhibitors sent for the 3D hall, those waiting for a decision first (see lib/boothDesign.ts). */
router.get("/:id/booth-designs", async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibitionExhibitor:view");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const rows = await prisma.boothDesign.findMany({
    where: { design: { not: Prisma.DbNull }, participation: { exhibitionId: existing.id, status: "confirmed" } },
    select: {
      ...boothDesignSelect,
      participationId: true,
      participation: {
        select: {
          business: { select: { companyName: true, logoUrl: true } },
          stalls: { where: { status: "sold" }, select: { id: true, code: true, stallType: true, size: true, features: true }, orderBy: { code: "asc" } },
        },
      },
    },
    // "pending" is the first value of the enum.
    orderBy: [{ status: "asc" }, { submittedAt: "asc" }],
  });
  res.json({
    boothDesigns: rows.map(({ participation, participationId, ...row }) => ({
      participationId,
      companyName: participation.business.companyName,
      logoUrl: participation.business.logoUrl,
      stalls: participation.stalls,
      ...boothDesignView(row),
    })),
  });
});

/**
 * Approve a design for the public hall, or send it back with a note; the approved one before it then stays in the
 * hall. Later, what is in the hall can be taken out, also with a note.
 */
router.patch("/:id/booth-designs/:participantId", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibitionExhibitor:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });
  const parsed = reviewBoothDesignSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { decision, version } = parsed.data;
  const note = decision === "approved" ? null : parsed.data.note!;

  const result = await prisma.$transaction(async (tx) => {
    // The exhibitor's own changes take the same row lock.
    await tx.$queryRaw`SELECT "id" FROM "exhibition_exhibitors" WHERE "id" = ${req.params.participantId} FOR UPDATE`;
    const current = await tx.boothDesign.findFirst({
      where: { participationId: req.params.participantId, design: { not: Prisma.DbNull }, participation: { exhibitionId: existing.id, status: "confirmed" } },
      include: { participation: { select: { exhibition: { select: { endDate: true, event: { select: { endDate: true } } } } } } },
    });
    if (!current) return { kind: "not_found" as const };
    if (current.version !== version) return { kind: "changed" as const };
    const waits = current.status === "pending";
    if (decision === "taken_out" ? waits || current.approvedDesign === null : !waits) return { kind: "decided" as const };
    if (decision === "approved" && eventIsOver(current.participation.exhibition)) return { kind: "over" as const };
    // The caller's role may have changed since the check above.
    await lockOrganizerForEntitlement(tx, existing.organizerId);
    if (req.user!.platformRole !== "super_admin") {
      const membership = await tx.organizerMembership.findFirst({
        where: { organizerId: existing.organizerId, userId: req.user!.id, status: "active", organizer: { suspended: false } },
        select: { role: true, customPermissions: true },
      });
      if (!membership || !organizerCan(membership, "exhibitionExhibitor:manage")) return { kind: "forbidden" as const };
    }
    const saved = await tx.boothDesign.update({
      where: { participationId: current.participationId },
      data: {
        status: decision === "approved" ? "approved" : "changes_requested",
        reviewNote: note,
        reviewedAt: new Date(),
        ...(decision === "approved"
          ? { approvedDesign: current.design as Prisma.InputJsonValue }
          : decision === "taken_out"
            ? { approvedDesign: Prisma.DbNull }
            : {}),
      },
      select: boothDesignSelect,
    });
    await enqueueBoothDesignReviewed(tx, current.participationId, saved.reviewedAt!, decision, req.user!.id, note);
    return { kind: "saved" as const, saved };
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Booth design not found" });
  if (result.kind === "forbidden") return res.status(404).json({ error: "Exhibition not found" });
  if (result.kind === "changed") return res.status(409).json({ error: "The exhibitor changed this design. Look at the new one and decide again." });
  if (result.kind === "decided") return res.status(409).json({ error: "Someone already decided on this design. Look at it again." });
  if (result.kind === "over") return res.status(409).json({ error: "This event is over, so its hall can no longer be changed." });
  await logAudit({
    actorUserId: req.user!.id,
    action: `booth_design.${decision}`,
    entityType: "ExhibitionExhibitor",
    entityId: req.params.participantId,
    metadata: { exhibitionId: existing.id, version },
  });
  res.json({ boothDesign: boothDesignView(result.saved) });
});

router.patch("/:id/exhibitors/:participantId/cancel", exhibitionMutationRateLimit, async (req, res) => {
  const existing = await loadWithPermission(req.params.id, req.user, "exhibitionExhibitor:manage");
  if (!existing) return res.status(404).json({ error: "Exhibition not found" });

  const application = await prisma.exhibitionExhibitor.findFirst({
    where: { id: req.params.participantId, exhibitionId: existing.id },
    select: { id: true },
  });
  if (!application) return res.status(404).json({ error: "Application not found" });

  // Cancellation through this endpoint is safe only before a stall is reserved
  // or payment begins. Releasing a reserved/sold stall here would bypass the
  // payment/refund lifecycle and could make a paid stall available to another
  // exhibitor. Lock and re-read the participation so a concurrent stall or
  // payment transition cannot race this decision.
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "exhibition_exhibitors" WHERE "id" = ${application.id} FOR UPDATE`;
    const current = await tx.exhibitionExhibitor.findFirst({
      where: { id: application.id, exhibitionId: existing.id },
      select: { id: true, status: true },
    });
    if (!current) return { kind: "not_found" as const };
    if (current.status === "cancelled" || current.status === "rejected") {
      return { kind: "already_closed" as const, status: current.status };
    }
    if (current.status !== "applied" && current.status !== "approved") {
      return { kind: "requires_payment_workflow" as const, status: current.status };
    }

    const updated = await tx.exhibitionExhibitor.updateMany({
      where: {
        id: current.id,
        exhibitionId: existing.id,
        status: { in: ["applied", "approved"] },
      },
      data: { status: "cancelled" },
    });
    if (updated.count !== 1) return { kind: "changed" as const };
    await endStallClaims(tx, current.id);
    return {
      kind: "cancelled" as const,
      participant: await tx.exhibitionExhibitor.findUniqueOrThrow({ where: { id: current.id } }),
      previousStatus: current.status,
    };
  });

  if (result.kind === "not_found") return res.status(404).json({ error: "Application not found" });
  if (result.kind === "already_closed") return res.status(400).json({ error: `Already ${result.status}` });
  if (result.kind === "requires_payment_workflow") {
    return res.status(409).json({
      error: "This exhibitor has reserved a stall or started payment. Use the cancellation and refund workflow instead of directly releasing the stall.",
      status: result.status,
    });
  }
  if (result.kind === "changed") {
    return res.status(409).json({ error: "This application changed while it was being cancelled. Refresh and try again." });
  }

  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibitor.participation_cancelled_by_organizer",
    entityType: "ExhibitionExhibitor",
    entityId: result.participant.id,
    metadata: { exhibitionId: existing.id, previousStatus: result.previousStatus, status: "cancelled" },
  });
  await offerFreedStalls(existing.id);
  res.json({ participant: result.participant });
});

export default router;
