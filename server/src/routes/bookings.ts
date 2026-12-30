import { Router } from "express";
import { periodOf, periodQuery } from "../lib/reportPeriod";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { profileMutationRateLimit, ticketPdfRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { withLockedExhibitionAccess } from "../lib/lockedExhibitionAccess";
import { parseExhibitorPassToken } from "../lib/exhibitorPass";
import { logAudit } from "../lib/audit";
import { RESEND_MESSAGES, queueTicketResend } from "../lib/ticketResend";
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

// Visitor tickets live in the Event checkout (routes/eventTicket*.ts). Old exhibition bookings were converted
// into Event ticket orders (lib/legacyTicketConversion.ts), so this router keeps only visitor lists, ticket
// types and stall bookings.

// A buyer's own stall bookings: the exhibition without the organizer's internal user id, and only the descriptive
// fields of the stall (the stall row is the live one, so after a cancelled booking it can belong to someone else).
const BUYER_EXHIBITION = { omit: { ownerId: true } } as const;
const BUYER_STALL = { select: { id: true, code: true, stallType: true, size: true, zone: true, price: true } } as const;

// Resolve a scanned exhibitor entry pass (QR) to the booking it stands for. The signature is checked first
// (a forged or malformed token is indistinguishable from an unknown one), then scanner permission is
// revalidated under the exhibition lock before any business detail is returned.
router.get("/stalls/pass/:token", requireOrganizerAccess, async (req, res) => {
  const eventId = z.string().trim().min(1).max(128).optional().safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "A valid eventId is required" });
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
        instalment: { select: { schedule: { select: { status: true } } } },
        stall: { select: { code: true, stallType: true, size: true } },
        exhibitionExhibitor: { select: { business: { select: { companyName: true, logoUrl: true } } } },
        exhibition: { select: { name: true, eventId: true, event: { select: { title: true } } } },
      },
    }),
  );
  if (!booking) return res.status(404).json({ error: "Pass not found" });
  // The scanner at the entrance says which event it is for, as it does for a visitor's ticket.
  if (eventId.data && booking.exhibition.eventId !== eventId.data) {
    await logAudit({
      actorUserId: req.user!.id,
      action: "exhibitor.pass_rejected_wrong_event",
      entityType: "StallBooking",
      entityId: booking.id,
      metadata: { exhibitionId: candidate.exhibitionId, scannedForEventId: eventId.data },
    });
    return res.status(409).json({ error: "This pass is for a different event", code: "WRONG_EVENT" });
  }
  // A refunded or unpaid booking no longer entitles the exhibitor to a stall.
  // On a payment plan every part has to be paid.
  const valid = booking.payment?.status === "paid" && (!booking.instalment || booking.instalment.schedule.status === "COMPLETED");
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

// -------- Visitors: every ticket holder across the organizer's events --------

const visitorsQuery = z.object({
  event: z.string().max(80).optional(),
  view: z.enum(VISITOR_VIEWS).default("all"),
  ...periodQuery,
  dates: z.enum(["issued", "arrived"]).default("issued"),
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
    filters: { organizerIds, scope, search: parsed.data.search, view: parsed.data.view, period: periodOf(parsed.data), periodOn: parsed.data.dates },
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
