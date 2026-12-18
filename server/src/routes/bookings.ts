import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { eventTicketCheckInRateLimit, profileMutationRateLimit, ticketPdfRateLimit } from "../middleware/rateLimit";
import { isPlatformAdmin, organizerIdsWithPermission } from "../lib/access";
import { can, organizerRoleToRole } from "../lib/permissions";
import { withLockedExhibitionAccess } from "../lib/lockedExhibitionAccess";
import { generateQrDataUrl } from "../lib/qrcode";
import { parseExhibitorPassToken } from "../lib/exhibitorPass";
import { logAudit } from "../lib/audit";
import { RESEND_MESSAGES, queueTicketResend } from "../lib/ticketResend";
import { canCheckInForExhibitionStatus } from "../lib/scannerEligibility";
import {
  MAX_VISITOR_EXPORT_ROWS,
  VISITOR_PAGE_SIZE,
  VISITOR_VIEWS,
  buildVisitorsCsv,
  countVisitors,
  listVisitors,
  parseVisitorScope,
  visitorEventOptions,
} from "../lib/organizerVisitors";
import { listOrganizerTicketTypes } from "../lib/organizerTicketTypes";

const router = Router();

router.use(requireAuth);

// -------- Ticket bookings --------

// Ticket purchases are made through the Event checkout (POST /api/event-ticket-reservations, then
// /api/event-ticket-orders). There is no endpoint that creates a TicketBooking any more; the routes below read,
// scan and check in the bookings that already exist.

router.get("/tickets/:id/qr", async (req, res) => {
  const booking = await prisma.ticketBooking.findFirst({
    where: { id: req.params.id, buyerUserId: req.user!.id },
  });
  if (!booking) return res.status(404).json({ error: "Booking not found" });

  const qrImage = await generateQrDataUrl(booking.qrCode);
  res.json({ qrCode: booking.qrCode, qrImage });
});

// A buyer's own bookings: the exhibition without the organizer's internal user id, and only the descriptive
// fields of the stall (the stall row is the live one, so after a cancelled booking it can belong to someone else).
const BUYER_EXHIBITION = { omit: { ownerId: true } } as const;
const BUYER_STALL = { select: { id: true, code: true, stallType: true, size: true, zone: true, price: true } } as const;

router.get("/tickets/mine", async (req, res) => {
  const bookings = await prisma.ticketBooking.findMany({
    where: { buyerUserId: req.user!.id },
    include: { exhibition: BUYER_EXHIBITION, ticketType: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ bookings });
});

// UI-04 — single-ticket detail for the visitor who owns it. Mirrors
// GET /tickets/:id/qr's exact ownership check (buyerUserId from the
// authenticated session, never a client-supplied id) and GET /tickets/mine's
// include shape, so a "ticket details" page has a real endpoint to
// deep-link/refresh against instead of only ever deriving detail from the
// full list client-side. A booking that exists but belongs to someone else
// 404s identically to one that doesn't exist at all — never a 403 — so this
// can't be used to enumerate other visitors' ticket ids.
router.get("/tickets/:id", async (req, res) => {
  const booking = await prisma.ticketBooking.findFirst({
    where: { id: req.params.id, buyerUserId: req.user!.id },
    include: { exhibition: BUYER_EXHIBITION, ticketType: true },
  });
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  res.json({ booking });
});

router.get("/tickets/lookup/:qrCode", requireOrganizerAccess, async (req, res) => {
  // Resolve only the Exhibition scope first; no booking details are returned
  // until the scanner permission is revalidated under the organizer lock.
  const candidate = await prisma.ticketBooking.findFirst({
    where: { qrCode: req.params.qrCode },
    select: { exhibitionId: true },
  });
  if (!candidate) return res.status(404).json({ error: "Booking not found" });

  const booking = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) =>
    tx.ticketBooking.findFirst({
      where: { qrCode: req.params.qrCode, exhibitionId: exhibition.id },
      include: {
        exhibition: true,
        ticketType: true,
        checkIns: { orderBy: { scannedAt: "desc" }, take: 1, include: { scannedByUser: { select: { fullName: true, email: true } } } },
      },
    }),
  );
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  return res.json({ booking });
});

// Resolve a scanned exhibitor entry pass (QR) to the booking it stands for. Organizer-scoped
// exactly like the visitor ticket lookup: the signature is checked first (a forged or malformed
// token is indistinguishable from an unknown one), then scanner permission is revalidated under
// the exhibition lock before any business detail is returned.
router.get("/stalls/pass/:token", requireOrganizerAccess, async (req, res) => {
  const stallBookingId = parseExhibitorPassToken(req.params.token);
  if (!stallBookingId) return res.status(404).json({ error: "Pass not found" });
  const candidate = await prisma.stallBooking.findUnique({ where: { id: stallBookingId }, select: { exhibitionId: true } });
  if (!candidate) return res.status(404).json({ error: "Pass not found" });

  const booking = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) =>
    tx.stallBooking.findFirst({
      where: { id: stallBookingId, exhibitionId: exhibition.id },
      select: {
        id: true,
        paymentStatus: true,
        payment: { select: { status: true } },
        stall: { select: { code: true, stallType: true, size: true } },
        exhibitionExhibitor: { select: { business: { select: { companyName: true, logoUrl: true } } } },
        exhibition: { select: { name: true, event: { select: { title: true } } } },
      },
    }),
  );
  if (!booking) return res.status(404).json({ error: "Pass not found" });
  // A refunded or unpaid booking no longer entitles the exhibitor to a stall.
  const valid = booking.payment?.status === "paid";
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibitor.pass_verified",
    entityType: "StallBooking",
    entityId: booking.id,
    metadata: { valid, exhibitionId: candidate.exhibitionId },
  });
  return res.json({
    valid,
    pass: {
      bookingId: booking.id,
      businessName: booking.exhibitionExhibitor?.business.companyName ?? null,
      logoUrl: booking.exhibitionExhibitor?.business.logoUrl ?? null,
      stall: booking.stall,
      exhibitionName: booking.exhibition.event?.title ?? booking.exhibition.name,
      paymentStatus: booking.payment?.status ?? booking.paymentStatus,
    },
  });
});

const checkInSchema = z.object({
  // Re-entry/correction on a ticket that's already checked in. Requires
  // checkin:override (owner/admin only) — a plain scanner cannot self-
  // authorize a duplicate check-in just by retrying.
  force: z.boolean().optional(),
});

router.patch("/tickets/:id/check-in", requireOrganizerAccess, eventTicketCheckInRateLimit, async (req, res) => {
  // Resolve only the Exhibition scope before taking locks. The booking and its
  // current state are re-read after organizer membership and Exhibition
  // lifecycle state have been serialized.
  const candidate = await prisma.ticketBooking.findUnique({
    where: { id: req.params.id },
    select: { exhibitionId: true },
  });
  if (!candidate) return res.status(404).json({ error: "Booking not found" });

  const result = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) => {
    const booking = await tx.ticketBooking.findFirst({
      where: { id: req.params.id, exhibitionId: exhibition.id },
      include: {
        exhibition: { select: { status: true } },
        checkIns: { orderBy: { scannedAt: "desc" }, take: 1, include: { scannedByUser: { select: { fullName: true, email: true } } } },
      },
    });
    if (!booking) return { kind: "not_found" as const };

    const parsed = checkInSchema.safeParse(req.body ?? {});
    if (!parsed.success) return { kind: "bad_request" as const, error: parsed.error.issues[0].message };

    if (!canCheckInForExhibitionStatus(booking.exhibition.status)) {
      return { kind: "exhibition_unavailable" as const, status: booking.exhibition.status };
    }
    if (booking.paymentStatus !== "paid") return { kind: "payment_invalid" as const };

    const alreadyCheckedIn = booking.checkInStatus;
    if (alreadyCheckedIn && !parsed.data.force) {
      return { kind: "already_checked_in" as const, lastCheckIn: booking.checkIns[0] ?? null };
    }

    if (alreadyCheckedIn && parsed.data.force && !isPlatformAdmin(req.user!)) {
      const membership = await tx.organizerMembership.findFirst({
        where: {
          organizerId: exhibition.organizerId,
          userId: req.user!.id,
          status: "active",
          organizer: { suspended: false },
        },
        select: { role: true },
      });
      if (!membership || !can(organizerRoleToRole(membership.role), "checkin:override")) {
        return { kind: "override_forbidden" as const };
      }
    }

    // The organizer and Exhibition locks remain held through the conditional
    // state transition and CheckIn insert. The conditional update is retained
    // as a second line of defense against duplicate scans from other paths.
    if (!alreadyCheckedIn) {
      const claimed = await tx.ticketBooking.updateMany({
        where: { id: booking.id, exhibitionId: exhibition.id, checkInStatus: false },
        data: { checkInStatus: true, checkInTime: new Date() },
      });
      if (claimed.count === 0) return { kind: "race_already_checked_in" as const };
    }

    const checkIn = await tx.checkIn.create({
      data: {
        ticketBookingId: booking.id,
        scannedByUserId: req.user!.id,
        method: "qr",
        isOverride: alreadyCheckedIn,
      },
    });
    const updatedBooking = await tx.ticketBooking.findUniqueOrThrow({ where: { id: booking.id } });
    return { kind: "checked_in" as const, booking: updatedBooking, checkIn, wasOverride: alreadyCheckedIn };
  });

  if (!result || result.kind === "not_found") return res.status(404).json({ error: "Booking not found" });
  if (result.kind === "bad_request") return res.status(400).json({ error: result.error });
  if (result.kind === "exhibition_unavailable") {
    return res.status(423).json({ error: `Check-in is unavailable while this exhibition is ${result.status}` });
  }
  if (result.kind === "payment_invalid") {
    return res.status(400).json({ error: "This ticket has not been paid for and cannot be checked in" });
  }
  if (result.kind === "already_checked_in") {
    return res.status(409).json({
      error: "This ticket has already been checked in",
      lastCheckIn: result.lastCheckIn,
    });
  }
  if (result.kind === "override_forbidden") {
    return res.status(403).json({ error: "Re-entry after a duplicate check-in requires owner/admin authorization" });
  }
  if (result.kind === "race_already_checked_in") {
    return res.status(409).json({ error: "This ticket was just checked in by another scan" });
  }

  return res.json({ booking: result.booking, checkIn: result.checkIn, wasOverride: result.wasOverride });
});

router.get("/tickets/:id/checkins", requireOrganizerAccess, async (req, res) => {
  const candidate = await prisma.ticketBooking.findUnique({
    where: { id: req.params.id },
    select: { exhibitionId: true },
  });
  if (!candidate) return res.status(404).json({ error: "Booking not found" });

  const checkIns = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) => {
    const booking = await tx.ticketBooking.findFirst({
      where: { id: req.params.id, exhibitionId: exhibition.id },
      select: { id: true },
    });
    if (!booking) return null;
    return tx.checkIn.findMany({
      where: { ticketBookingId: booking.id },
      include: { scannedByUser: { select: { fullName: true, email: true } } },
      orderBy: { scannedAt: "desc" },
    });
  });
  if (!checkIns) return res.status(404).json({ error: "Booking not found" });
  return res.json({ checkIns });
});

router.get("/tickets", requireOrganizerAccess, async (req, res) => {
  const exhibitionId = req.query.exhibitionId as string | undefined;
  const organizerIds = await organizerIdsWithPermission(req.user!, "booking:view");
  const bookings = organizerIds.length
    ? await prisma.ticketBooking.findMany({
        where: {
          exhibition: { organizerId: { in: organizerIds }, OR: [{ eventId: null }, { event: { archivedAt: null } }] },
          ...(exhibitionId ? { exhibitionId } : {}),
        },
        include: { exhibition: true, ticketType: true },
        orderBy: { createdAt: "desc" },
      })
    : [];
  res.json({ bookings });
});

// -------- Visitors: every ticket holder across the organizer's events --------

const visitorsQuery = z.object({
  event: z.string().max(80).optional(),
  view: z.enum(VISITOR_VIEWS).default("all"),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});

async function visitorFilters(req: import("express").Request) {
  const parsed = visitorsQuery.safeParse(req.query);
  if (!parsed.success) return { error: parsed.error.issues[0].message } as const;
  const scope = parseVisitorScope(parsed.data.event);
  if (scope === "invalid") return { error: "Unknown event" } as const;
  const organizerIds = await organizerIdsWithPermission(req.user!, "booking:view");
  return {
    filters: { organizerIds, scope, search: parsed.data.search, view: parsed.data.view },
    page: parsed.data.page,
  } as const;
}

router.get("/visitors", requireOrganizerAccess, async (req, res) => {
  const result = await visitorFilters(req);
  if ("error" in result) return res.status(400).json({ error: result.error });
  const { filters, page } = result;
  if (filters.organizerIds.length === 0) {
    return res.json({ events: [], counts: { all: 0, checked_in: 0, not_checked_in: 0, cancelled: 0 }, total: 0, page: 1, pageSize: VISITOR_PAGE_SIZE, visitors: [] });
  }
  const [events, counts] = await Promise.all([visitorEventOptions(filters.organizerIds), countVisitors(filters)]);
  const total = counts[filters.view];
  const lastPage = Math.max(1, Math.ceil(total / VISITOR_PAGE_SIZE));
  const current = Math.min(page, lastPage);
  const visitors = await listVisitors(filters, { skip: (current - 1) * VISITOR_PAGE_SIZE, take: VISITOR_PAGE_SIZE });
  return res.json({ events, counts, total, page: current, pageSize: VISITOR_PAGE_SIZE, visitors });
});

router.get("/visitors/export", requireOrganizerAccess, async (req, res) => {
  const result = await visitorFilters(req);
  if ("error" in result) return res.status(400).json({ error: result.error });
  const { filters } = result;
  if (filters.organizerIds.length === 0) return res.status(403).json({ error: "You don't have access to visitors" });
  const counts = await countVisitors(filters);
  if (counts[filters.view] > MAX_VISITOR_EXPORT_ROWS) {
    return res.status(413).json({ error: `Export is limited to ${MAX_VISITOR_EXPORT_ROWS.toLocaleString("en-US")} visitors. Pick one event or a status and try again.` });
  }
  const { csv, count } = await buildVisitorsCsv(filters);
  await logAudit({
    actorUserId: req.user!.id,
    action: "visitors.exported",
    entityType: "Organizer",
    entityId: filters.organizerIds[0],
    metadata: { count, organizerIds: filters.organizerIds, event: req.query.event ?? null, view: filters.view, search: filters.search ?? null },
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="visitors-${new Date().toISOString().slice(0, 10)}.csv"`);
  return res.send(csv);
});

// Support actions on one ticket from the Visitors list: send it again to its holder, or fix the
// name on it. Needs the right to edit events; the ticket must belong to one of those organizers.
router.post("/visitors/tickets/:ticketId/resend", requireOrganizerAccess, ticketPdfRateLimit, async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "event:update");
  const result = await queueTicketResend(req.params.ticketId, { organizerIds });
  if (!result.ok) {
    const status = result.reason === "not_found" ? 404 : result.reason === "throttled" ? 429 : 409;
    return res.status(status).json({ error: RESEND_MESSAGES[result.reason], code: `TICKET_RESEND_${result.reason.toUpperCase()}` });
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventTicket.resent", entityType: "EventTicket", entityId: req.params.ticketId, metadata: { by: "organizer" } });
  res.status(202).json({ message: "We've emailed the ticket to its holder." });
});

const organizerHolderSchema = z.object({ attendeeName: z.string().trim().min(2, "Enter the guest's full name").max(200) });

router.patch("/visitors/tickets/:ticketId/holder", requireOrganizerAccess, profileMutationRateLimit, async (req, res) => {
  const parsed = organizerHolderSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid details" });
  const organizerIds = await organizerIdsWithPermission(req.user!, "event:update");
  if (organizerIds.length === 0) return res.status(404).json({ error: "Ticket not found" });
  const ticket = await prisma.eventTicket.findFirst({
    where: { id: req.params.ticketId, event: { organizerId: { in: organizerIds } } },
    select: { id: true, status: true, attendeeName: true, event: { select: { status: true, archivedAt: true, endDate: true } } },
  });
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });
  const ended = ticket.event.endDate && ticket.event.endDate.getTime() + 86_400_000 < Date.now();
  if (ticket.status !== "ACTIVE") return res.status(409).json({ error: "Only a ticket that hasn't been used, cancelled or refunded can be changed." });
  if (ticket.event.archivedAt || ticket.event.status === "CANCELLED" || ticket.event.status === "COMPLETED" || ended) {
    return res.status(409).json({ error: "This event is over or cancelled, so its tickets can't be changed." });
  }
  // Same guard as the holder's own change: only an unused ticket, and the status is re-checked in the write.
  const updated = await prisma.eventTicket.updateMany({ where: { id: ticket.id, status: "ACTIVE" }, data: { attendeeName: parsed.data.attendeeName } });
  if (updated.count !== 1) return res.status(409).json({ error: "This ticket changed while you were editing it. Reload and try again." });
  await logAudit({ actorUserId: req.user!.id, action: "eventTicket.holder_changed", entityType: "EventTicket", entityId: ticket.id, metadata: { fromName: ticket.attendeeName, toName: parsed.data.attendeeName, by: "organizer" } });
  res.json({ ticket: { id: ticket.id, attendeeName: parsed.data.attendeeName } });
});

// -------- Ticket types: every ticket type across the organizer's events, with sales --------

router.get("/ticket-types", requireOrganizerAccess, async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "booking:view");
  if (organizerIds.length === 0) return res.json({ events: [], ticketTypes: [], showRevenue: false });
  const moneyOrganizerIds = (await organizerIdsWithPermission(req.user!, "payment:view")).filter((id) => organizerIds.includes(id));
  const [events, ticketTypes] = await Promise.all([
    visitorEventOptions(organizerIds),
    listOrganizerTicketTypes(organizerIds, moneyOrganizerIds),
  ]);
  return res.json({ events, ticketTypes, showRevenue: moneyOrganizerIds.length > 0 });
});

// -------- Stall bookings --------
//
// There is deliberately no direct "POST /stalls" here anymore. Stalls are
// rented by exhibitor businesses, not purchased by visitors — the old
// endpoint let any authenticated user claim any stall with freeform buyer
// text, bypassing organizer approval entirely (the "direct exhibitor to
// exhibition ownership" bug). A stall booking can now only be created via
// the exhibitor participation workflow (see exhibitorParticipations.ts:
// POST /api/exhibitor/participations/:id/stall, then .../payment), which
// requires an approved application first.

router.get("/stalls/mine", async (req, res) => {
  const bookings = await prisma.stallBooking.findMany({
    where: { buyerUserId: req.user!.id },
    include: { exhibition: BUYER_EXHIBITION, stall: BUYER_STALL },
    orderBy: { createdAt: "desc" },
  });
  res.json({ bookings });
});

router.get("/stalls", requireOrganizerAccess, async (req, res) => {
  const exhibitionId = req.query.exhibitionId as string | undefined;
  const organizerIds = await organizerIdsWithPermission(req.user!, "booking:view");
  const bookings = organizerIds.length
    ? await prisma.stallBooking.findMany({
        where: {
          exhibition: { organizerId: { in: organizerIds }, OR: [{ eventId: null }, { event: { archivedAt: null } }] },
          ...(exhibitionId ? { exhibitionId } : {}),
        },
        include: { exhibition: true, stall: true },
        orderBy: { createdAt: "desc" },
      })
    : [];
  res.json({ bookings });
});

export default router;
