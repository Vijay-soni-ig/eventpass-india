import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { getEventTicketByQrPayload } from "../lib/eventTicketIssuance";
import { BADGES_PER_SHEET, renderBadgesPdf, type BadgeLayout } from "../lib/badgePdf";
import { BADGE_TICKET, ticketBadge } from "../lib/ticketBadges";
import { isAfterLastDay, isMultiDayEvent, localDay } from "../lib/eventDays";
import { organizerIdsWithPermission } from "../lib/access";
import { liveHall, liveHallSeat, liveHallState, refreshLiveHall } from "../lib/liveHall";
import { withLockedEventAccess } from "../lib/lockedEventAccess";
import { requireAuth } from "../middleware/auth";
import { badgePdfRateLimit, eventTicketCheckInRateLimit, hallSeatRateLimit, ticketLookupRateLimit } from "../middleware/rateLimit";

const router = Router();
router.use(requireAuth);

/**
 * A scan sends the signed QR payload. Staff at the gate can also check someone
 * in by hand after finding their ticket with GET /lookup: that sends the
 * ticket id with the event, and is recorded as a MANUAL check-in. Both go
 * through the same locks and checks below.
 */
const checkInSchema = z.union([
  z.object({
    qrPayload: z.string().trim().min(10).max(4096),
    eventId: z.string().trim().min(1).max(128).optional(),
    zone: z.string().trim().min(1).max(40).optional(),
  }),
  z.object({
    ticketId: z.string().trim().uuid(),
    eventId: z.string().trim().min(1).max(128),
    zone: z.string().trim().min(1).max(40).optional(),
  }),
]);

type CheckInMethod = "QR" | "MANUAL";

const lookupSchema = z.object({
  eventId: z.string().trim().min(1).max(128),
  q: z.string().trim().min(2, "Type at least 2 characters").max(120),
});

type ZoneClient = Pick<typeof prisma, "eventTicketType">;

/** Every zone name used by this event's ticket types, in the spelling first used. */
async function eventZones(tx: ZoneClient, eventId: string): Promise<string[]> {
  const types = await tx.eventTicketType.findMany({
    where: { eventId, status: { not: "ARCHIVED" }, NOT: { accessZones: { isEmpty: true } } },
    select: { accessZones: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  const zones: string[] = [];
  for (const type of types) {
    for (const zone of type.accessZones) {
      if (!zones.some((known) => known.toLowerCase() === zone.toLowerCase())) zones.push(zone);
    }
  }
  return zones;
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Find an event's tickets by ticket code, name or email, for checking someone in by hand. */
router.get("/lookup", ticketLookupRateLimit, async (req, res) => {
  const parsed = lookupSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid search" });
  const { eventId, q } = parsed.data;
  const pattern = `%${escapeLike(q)}%`;

  const result = await withLockedEventAccess(eventId, req.user!, "scanner:use", async (tx, event) => {
    const checkInModule = await tx.eventModuleEnablement.findUnique({
      where: { eventId_moduleType: { eventId: event.id, moduleType: "CHECK_IN" } },
      select: { enabled: true },
    });
    if (!checkInModule?.enabled) return { kind: "module_disabled" as const };
    const tickets = await tx.$queryRaw<Array<{
      id: string; ticketCode: string; attendeeName: string; attendeeEmail: string; status: string;
      checkedInAt: Date | null; ticketTypeName: string; seatLabel: string | null;
    }>>`
      SELECT t.id, t.ticket_code AS "ticketCode", t.attendee_name AS "attendeeName", t.attendee_email AS "attendeeEmail",
             t.status::text AS status, t.checked_in_at AS "checkedInAt", tt.name AS "ticketTypeName", t.seat_label AS "seatLabel"
        FROM event_tickets t
        JOIN event_ticket_types tt ON tt.id = t.event_ticket_type_id
       WHERE t.event_id = ${event.id}
         AND (t.ticket_code ILIKE ${pattern} OR t.attendee_name ILIKE ${pattern} OR t.attendee_email ILIKE ${pattern}
              -- An old exhibition ticket showed the first 8 characters of its QR as its code.
              OR upper(left(t.legacy_qr_code, 8)) = upper(${q}))
       ORDER BY (upper(t.ticket_code) = upper(${q}) OR upper(left(t.legacy_qr_code, 8)) = upper(${q})) DESC, t.attendee_name ASC
       LIMIT 10
    `;
    return { kind: "ok" as const, tickets };
  }, true);

  if (!result) return res.status(403).json({ error: "You are not authorized to scan tickets for this event" });
  if (result.kind === "module_disabled") return res.status(409).json({ error: "Check-in module is not enabled for this event" });
  return res.json({ tickets: result.tickets });
});

/** At most this many badges in one PDF (100 A4 sheets). */
const BADGE_LIMIT = 600;

const badgeQuerySchema = z.object({
  eventId: z.string().trim().min(1).max(128),
  /** One ticket's badge, e.g. right after checking them in. */
  ticketId: z.string().trim().uuid().optional(),
  ticketTypeId: z.string().trim().uuid().optional(),
  /** "yes": only people already checked in; "no": only people not yet here. */
  checkedIn: z.enum(["yes", "no"]).optional(),
  layout: z.enum(["label", "sheet"]).optional(),
});

/**
 * Name badges as a PDF: one ticket's (default layout: one 4 x 3 inch badge) or many (default: six per A4 sheet).
 * Only live tickets (not cancelled or refunded). The company line comes from a checkout question that asks for it.
 */
router.get("/badges.pdf", badgePdfRateLimit, async (req, res) => {
  const parsed = badgeQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid badge request" });
  const query = parsed.data;

  const result = await withLockedEventAccess(query.eventId, req.user!, "scanner:use", async (tx, event) => {
    const checkInModule = await tx.eventModuleEnablement.findUnique({
      where: { eventId_moduleType: { eventId: event.id, moduleType: "CHECK_IN" } },
      select: { enabled: true },
    });
    if (!checkInModule?.enabled) return { kind: "module_disabled" as const };
    const details = await tx.event.findUniqueOrThrow({ where: { id: event.id }, select: { title: true } });
    const tickets = await tx.eventTicket.findMany({
      where: {
        eventId: event.id,
        status: query.checkedIn === "yes" ? "USED" : query.checkedIn === "no" ? "ACTIVE" : { in: ["ACTIVE", "USED"] },
        ...(query.ticketId ? { id: query.ticketId } : {}),
        ...(query.ticketTypeId ? { eventTicketTypeId: query.ticketTypeId } : {}),
      },
      orderBy: [{ attendeeName: "asc" }, { ticketCode: "asc" }],
      take: BADGE_LIMIT + 1,
      select: BADGE_TICKET,
    });
    return { kind: "ok" as const, title: details.title, tickets };
  }, true);

  if (!result) return res.status(403).json({ error: "You are not authorized to scan tickets for this event" });
  if (result.kind === "module_disabled") return res.status(409).json({ error: "Check-in module is not enabled for this event" });
  if (query.ticketId && result.tickets.length === 0) return res.status(404).json({ error: "No live ticket with that id for this event" });
  if (result.tickets.length === 0) return res.status(404).json({ error: "No tickets match. There are no badges to print." });
  if (result.tickets.length > BADGE_LIMIT) return res.status(413).json({ error: `More than ${BADGE_LIMIT} badges. Print those checked in and those not yet arrived separately.` });

  const badges = result.tickets.map((ticket) => ticketBadge(ticket, result.title));
  const layout: BadgeLayout = query.layout ?? (query.ticketId ? "label" : "sheet");
  const pdf = await renderBadgesPdf(badges, layout);
  const pages = layout === "label" ? badges.length : Math.ceil(badges.length / BADGES_PER_SHEET);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${query.ticketId ? `badge-${badges[0].ticketCode}` : "badges"}.pdf"`);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Badge-Count", String(badges.length));
  res.setHeader("X-Badge-Pages", String(pages));
  return res.send(pdf);
});

/** The zones tickets of this event are limited to (empty when every ticket works everywhere): the scanner's entrance list. */
router.get("/zones", async (req, res) => {
  const eventId = z.string().trim().min(1).max(128).safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "A valid eventId is required" });
  const result = await withLockedEventAccess(eventId.data, req.user!, "scanner:use", async (tx, event) => ({ zones: await eventZones(tx, event.id) }), true);
  if (!result) return res.status(403).json({ error: "You are not authorized to scan tickets for this event" });
  return res.json(result);
});

/** Answers for someone who may scan at this event and has check-in switched on, or sends the refusal and returns null. Takes no lock: these are read every few seconds. */
async function hallEvent(req: Request, res: Response): Promise<{ id: string; organizerId: string } | null> {
  const eventId = z.string().trim().min(1).max(128).safeParse(req.query.eventId);
  if (!eventId.success) { res.status(400).json({ error: "A valid eventId is required" }); return null; }
  const event = await prisma.event.findUnique({
    where: { id: eventId.data },
    select: { organizerId: true, moduleEnablements: { where: { moduleType: "CHECK_IN", enabled: true }, select: { id: true } } },
  });
  if (!event || !(await organizerIdsWithPermission(req.user!, "scanner:use")).includes(event.organizerId)) {
    res.status(403).json({ error: "You are not authorized to scan tickets for this event" });
    return null;
  }
  if (event.moduleEnablements.length === 0) { res.status(409).json({ error: "Check-in module is not enabled for this event" }); return null; }
  return { id: eventId.data, organizerId: event.organizerId };
}

/** The hall as staff see it on show day: its seats and stage. What changes comes from /hall/state. */
router.get("/hall", async (req, res) => {
  const event = await hallEvent(req, res);
  if (event) return res.json(await liveHall(event.id));
});

router.get("/hall/state", async (req, res) => {
  const event = await hallEvent(req, res);
  if (!event) return;
  res.setHeader("Cache-Control", "no-store");
  return res.json(await liveHallState(event.id));
});

/**
 * Who one seat is for. Names are given one seat at a time, never for the whole hall at once. The phone number is only
 * for those who can see it in the bookings anyway: a person who came to scan tickets for a day doesn't get it.
 */
router.get("/hall/seat", hallSeatRateLimit, async (req, res) => {
  const event = await hallEvent(req, res);
  if (!event) return;
  const seatId = z.string().uuid().safeParse(req.query.seatId);
  const seat = seatId.success ? await liveHallSeat(event.id, seatId.data) : null;
  if (!seat) return res.status(404).json({ error: "Seat not found" });
  if (seat.ticket?.attendeePhone && !(await organizerIdsWithPermission(req.user!, "booking:view")).includes(event.organizerId)) seat.ticket.attendeePhone = null;
  return res.json(seat);
});

router.get("/summary", async (req, res) => {
  const eventId = z.string().trim().min(1).max(128).safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "A valid eventId is required" });

  const result = await withLockedEventAccess(eventId.data, req.user!, "scanner:use", async (tx, event) => {
    const currentEvent = await tx.event.findUnique({
      where: { id: event.id },
      select: {
        id: true,
        title: true,
        status: true,
        archivedAt: true,
        moduleEnablements: {
          where: { moduleType: "CHECK_IN", enabled: true },
          select: { id: true },
        },
      },
    });
    if (!currentEvent) return { kind: "not_found" as const };
    if (currentEvent.moduleEnablements.length === 0) return { kind: "module_disabled" as const };

    const [ticketCounts, recentScans] = await Promise.all([
      tx.eventTicket.groupBy({
        by: ["status"],
        where: { eventId: event.id },
        _count: { _all: true },
      }),
      tx.eventTicketCheckIn.findMany({
        where: { eventId: event.id },
        orderBy: { scannedAt: "desc" },
        take: 20,
        select: {
          id: true,
          scannedAt: true,
          method: true,
          eventTicket: {
            select: {
              ticketCode: true,
              attendeeName: true,
              eventTicketType: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const counts = { total: 0, active: 0, used: 0, cancelled: 0, refunded: 0 };
    for (const row of ticketCounts) {
      const count = row._count._all;
      counts.total += count;
      if (row.status === "ACTIVE") counts.active += count;
      if (row.status === "USED") counts.used += count;
      if (row.status === "CANCELLED") counts.cancelled += count;
      if (row.status === "REFUNDED") counts.refunded += count;
    }

    return {
      kind: "ok" as const,
      event: { id: currentEvent.id, title: currentEvent.title, status: currentEvent.status, archived: Boolean(currentEvent.archivedAt) },
      counts: {
        ...counts,
        // Over tickets that can still be used, as event analytics and the dashboard count it: a refunded or
        // cancelled ticket was never going to arrive.
        checkInRate: counts.active + counts.used > 0 ? Math.round((counts.used / (counts.active + counts.used)) * 10000) / 100 : 0,
      },
      recentScans,
    };
  }, true);

  if (!result || result.kind === "not_found") {
    return res.status(403).json({ error: "You are not authorized to view check-in operations for this event" });
  }
  if (result.kind === "module_disabled") {
    return res.status(409).json({ error: "Check-in module is not enabled for this event" });
  }

  return res.json({ event: result.event, counts: result.counts, recentScans: result.recentScans });
});

/** "2027-01-02" as "2 January 2027". */
const dayText = (day: string) => new Date(`${day}T00:00:00.000Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

router.post("/", eventTicketCheckInRateLimit, async (req, res) => {
  const parsed = checkInSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid QR payload" });
  }

  const method: CheckInMethod = "ticketId" in parsed.data ? "MANUAL" : "QR";
  const requestedZone = parsed.data.zone?.trim() || null;
  const ticket = "ticketId" in parsed.data
    ? await prisma.eventTicket
        .findFirst({ where: { id: parsed.data.ticketId, eventId: parsed.data.eventId }, select: { id: true, eventId: true } })
        .then((found) => (found ? { id: found.id, event_id: found.eventId } : null))
    : await getEventTicketByQrPayload(parsed.data.qrPayload, { entry: true });
  if (!ticket) return res.status(404).json({ error: method === "MANUAL" ? "Ticket not found" : "Invalid or unrecognized ticket QR code" });

  if (parsed.data.eventId && String(ticket.event_id) !== parsed.data.eventId) {
    return res.status(409).json({ error: "This ticket belongs to a different event" });
  }

  const result = await withLockedEventAccess(String(ticket.event_id), req.user!, "scanner:use", async (tx, event) => {
    const checkInModule = await tx.eventModuleEnablement.findUnique({
      where: { eventId_moduleType: { eventId: event.id, moduleType: "CHECK_IN" } },
      select: { enabled: true },
    });
    if (!checkInModule?.enabled) return { kind: "module_disabled" as const };
    // Match refund lock ordering: Payment first, then the ticket. This prevents
    // check-in from racing a refund that has already entered PROCESSING.
    const paymentRows = await tx.$queryRawUnsafe<Array<{ payment_id: string }>>(
      `SELECT o."paymentId" AS "payment_id"
         FROM "event_tickets" t
         JOIN "event_ticket_orders" o ON o."id" = t."event_ticket_order_id"
        WHERE t."id" = $1`,
      String(ticket.id),
    );
    const paymentId = paymentRows[0]?.payment_id;
    if (!paymentId) return { kind: "not_found" as const };
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "event_tickets" WHERE "id" = ${String(ticket.id)} FOR UPDATE`;

    const rows = await tx.$queryRawUnsafe<Array<{
      id: string;
      event_id: string;
      event_ticket_order_id: string;
      status: string;
      order_status: string;
      payment_status: string;
      event_status: string;
      archived_at: Date | null;
      checked_in_at: Date | null;
      start_date: Date | null;
      end_date: Date | null;
      timezone: string;
      visit_date: Date | null;
    }>>(
      `SELECT t."id", t."event_id", t."event_ticket_order_id", t."status",
              (SELECT r."visitDate" FROM "event_ticket_reservations" r
                WHERE r."orderId" = o."id" AND r."eventTicketTypeId" = t."event_ticket_type_id" LIMIT 1) AS "visit_date",
              o."status" AS "order_status", p."status" AS "payment_status",
              e."status" AS "event_status", e."archivedAt" AS "archived_at", t."checked_in_at",
              e."startDate" AS "start_date", e."endDate" AS "end_date", e."timezone" AS "timezone"
         FROM "event_tickets" t
         JOIN "event_ticket_orders" o ON o."id" = t."event_ticket_order_id"
         JOIN "payments" p ON p."id" = o."paymentId"
         JOIN "events" e ON e."id" = t."event_id"
        WHERE t."id" = $1
        FOR UPDATE OF t, o, e`,
      String(ticket.id),
    );
    const current = rows[0];
    if (!current || current.event_id !== event.id) return { kind: "not_found" as const };
    // Zones: when some ticket types are limited to parts of the event (a concert hall and an expo ground, say),
    // a scan must say which entrance it is, and the ticket's type must include it.
    const knownZones = await eventZones(tx, event.id);
    const usesZones = knownZones.length > 0;
    let scanZone: string | null = null;
    if (usesZones) {
      if (!requestedZone) return { kind: "zone_required" as const, zones: knownZones };
      scanZone = knownZones.find((known) => known.toLowerCase() === requestedZone.toLowerCase()) ?? null;
      if (!scanZone) return { kind: "zone_unknown" as const, zones: knownZones };
    }
    // A ticket for an event that runs several days, or one with several zones, is USED after its first entry
    // (refunds, lead capture and reports all read USED as "attended"), but it may come back: once per day, and
    // once per zone each day. A ticket bought for one chosen day does not come back on a second day (see below).
    const multiDay = isMultiDayEvent(current.start_date, current.end_date);
    const nowForDay = new Date();
    // An event without an end date ends on the day it starts.
    const lastDay = current.end_date ?? current.start_date;
    const pastLastDay = lastDay ? isAfterLastDay(lastDay, nowForDay, current.timezone) : multiDay;
    const returningVisitor = current.status === "USED" && (multiDay || usesZones) && !pastLastDay;
    if (current.status !== "ACTIVE" && !returningVisitor) {
      const last = await tx.eventTicketCheckIn.findFirst({
        where: { eventTicketId: current.id },
        orderBy: { scannedAt: "desc" },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: current.status === "USED" ? "EVENT_TICKET_DUPLICATE_CHECKIN_REJECTED" : "EVENT_TICKET_CHECKIN_REJECTED",
          entityType: "EventTicket",
          entityId: current.id,
          metadata: { eventId: current.event_id, status: current.status, method },
        },
      });
      return { kind: "already_processed" as const, status: current.status, last };
    }
    // A payment is "partially_refunded" when some other ticket of the order was
    // refunded on its own; this ticket is still paid for while it is ACTIVE.
    if (current.order_status !== "PAID" || (current.payment_status !== "paid" && current.payment_status !== "partially_refunded")) {
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: "EVENT_TICKET_CHECKIN_REJECTED_UNPAID",
          entityType: "EventTicket",
          entityId: current.id,
          metadata: { eventId: current.event_id, orderStatus: current.order_status, method },
        },
      });
      return { kind: "payment_invalid" as const };
    }
    const pendingRefund = await tx.refund.findFirst({
      // Only a refund of this ticket, or of the whole order, stops this ticket at the gate.
      where: { paymentId, status: { in: ["REQUESTED", "PROCESSING"] }, OR: [{ eventTicketId: null }, { eventTicketId: current.id }] },
      select: { id: true },
    });
    if (pendingRefund) {
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: "EVENT_TICKET_CHECKIN_REJECTED_REFUND_PENDING",
          entityType: "EventTicket",
          entityId: current.id,
          metadata: { eventId: current.event_id, refundId: pendingRefund.id, method },
        },
      });
      return { kind: "refund_pending" as const };
    }
    if (current.event_status !== "PUBLISHED" || current.archived_at) {
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: "EVENT_TICKET_CHECKIN_REJECTED_EVENT_UNAVAILABLE",
          entityType: "EventTicket",
          entityId: current.id,
          metadata: { eventId: current.event_id, eventStatus: current.event_status, archived: Boolean(current.archived_at), method },
        },
      });
      return { kind: "event_unavailable" as const };
    }

    if (usesZones && scanZone) {
      const typeRow = await tx.eventTicket.findUnique({ where: { id: current.id }, select: { eventTicketType: { select: { accessZones: true } } } });
      const allowed = typeRow?.eventTicketType.accessZones ?? [];
      if (allowed.length > 0 && !allowed.some((zone) => zone.toLowerCase() === scanZone!.toLowerCase())) {
        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: "EVENT_TICKET_CHECKIN_REJECTED_WRONG_ZONE",
            entityType: "EventTicket",
            entityId: current.id,
            metadata: { eventId: current.event_id, zone: scanZone, allowed, method },
          },
        });
        return { kind: "wrong_zone" as const, zone: scanZone, allowed };
      }
    }

    const now = nowForDay;
    const today = localDay(now, current.timezone);
    const firstDay = current.start_date?.toISOString().slice(0, 10) ?? null;
    if (firstDay && today < firstDay) {
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: "EVENT_TICKET_CHECKIN_REJECTED_TOO_EARLY",
          entityType: "EventTicket",
          entityId: current.id,
          metadata: { eventId: current.event_id, firstDay, method },
        },
      });
      return { kind: "too_early" as const, firstDay };
    }
    // The buyer picked one day. On another day of the event the gate still opens, because staff are standing there with
    // the visitor, and they are told. The ticket is good for one day in total: the first day it is used is its day.
    const visitDay = current.visit_date?.toISOString().slice(0, 10) ?? null;
    const otherDay = visitDay && visitDay !== today ? visitDay : null;
    if (returningVisitor) {
      const earlier = await tx.eventTicketCheckIn.findMany({
        where: { eventTicketId: current.id },
        orderBy: { scannedAt: "desc" },
        take: 30,
        select: { scannedAt: true, zone: true },
      });
      const usedOn = visitDay && earlier.length > 0 ? localDay(earlier[earlier.length - 1].scannedAt, current.timezone) : null;
      if (usedOn && usedOn !== today) {
        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: "EVENT_TICKET_DUPLICATE_CHECKIN_REJECTED",
            entityType: "EventTicket",
            entityId: current.id,
            metadata: { eventId: current.event_id, status: current.status, method, usedOn },
          },
        });
        return { kind: "used_other_day" as const, usedOn, last: earlier[0] };
      }
      const seenToday = earlier.find((row) => localDay(row.scannedAt, current.timezone) === today && (row.zone ?? null) === scanZone);
      if (seenToday) {
        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: "EVENT_TICKET_DUPLICATE_CHECKIN_REJECTED",
            entityType: "EventTicket",
            entityId: current.id,
            metadata: { eventId: current.event_id, status: current.status, method, sameDay: true },
          },
        });
        return { kind: "already_today" as const, last: seenToday };
      }
    }
    const updated = await tx.eventTicket.update({
      where: { id: current.id },
      data: returningVisitor ? { checkedInAt: current.checked_in_at ?? now } : { status: "USED", checkedInAt: now },
      select: {
        id: true,
        eventId: true,
        ticketCode: true,
        attendeeName: true,
        attendeeEmail: true,
        status: true,
        checkedInAt: true,
        seatLabel: true,
      },
    });
    const checkIn = await tx.eventTicketCheckIn.create({
      data: {
        eventTicketId: current.id,
        eventId: current.event_id,
        scannedByUserId: req.user!.id,
        method,
        zone: scanZone,
        scannedAt: now,
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: req.user!.id,
        action: "EVENT_TICKET_CHECKED_IN",
        entityType: "EventTicket",
        entityId: current.id,
        metadata: {
          eventId: current.event_id,
          ticketCode: updated.ticketCode,
          checkInId: checkIn.id,
          method,
          ...(scanZone ? { zone: scanZone } : {}),
          ...(otherDay ? { ticketIsForDay: otherDay } : {}),
        },
      },
    });
    return { kind: "checked_in" as const, ticket: updated, checkIn, otherDay };
  }, true);

  if (!result) return res.status(403).json({ error: "You are not authorized to scan tickets for this event" });
  if (result.kind === "module_disabled") return res.status(409).json({ error: "Check-in module is not enabled for this event" });
  if (result.kind === "not_found") return res.status(404).json({ error: "Ticket not found" });
  if (result.kind === "already_processed") {
    return res.status(409).json({
      error: result.status === "USED" ? "This ticket has already been checked in" : "This ticket is not usable",
      status: result.status,
      lastCheckIn: result.last,
    });
  }
  if (result.kind === "zone_required") {
    return res.status(400).json({ error: "Choose which entrance you are scanning at first.", code: "ZONE_REQUIRED", zones: result.zones });
  }
  if (result.kind === "zone_unknown") {
    return res.status(400).json({ error: "That entrance is not one of this event's zones.", code: "ZONE_UNKNOWN", zones: result.zones });
  }
  if (result.kind === "wrong_zone") {
    return res.status(409).json({ error: `This ticket does not include ${result.zone}. It works in: ${result.allowed.join(", ")}.`, code: "WRONG_ZONE", allowed: result.allowed });
  }
  if (result.kind === "already_today") {
    return res.status(409).json({
      error: "This ticket has already been checked in today",
      status: "USED",
      lastCheckIn: result.last,
    });
  }
  if (result.kind === "used_other_day") {
    return res.status(409).json({
      error: `This ticket is good for one day and was already used on ${dayText(result.usedOn)}`,
      code: "USED_ON_OTHER_DAY",
      status: "USED",
      lastCheckIn: result.last,
    });
  }
  if (result.kind === "too_early") {
    return res.status(409).json({ error: `Entry opens on ${dayText(result.firstDay)}. The ticket is not used up.`, code: "EVENT_NOT_STARTED" });
  }
  if (result.kind === "payment_invalid") {
    return res.status(409).json({ error: "This ticket is not backed by a paid order" });
  }
  if (result.kind === "refund_pending") {
    return res.status(409).json({ error: "This ticket has a refund in progress and cannot be checked in" });
  }
  if (result.kind === "event_unavailable") {
    return res.status(409).json({ error: "This event is not currently accepting check-ins" });
  }

  refreshLiveHall(result.ticket.eventId);
  return res.status(200).json({
    success: true,
    ticket: result.ticket,
    checkIn: result.checkIn,
    /** Set when the ticket was bought for a different day than today. */
    ticketIsForDay: result.otherDay,
  });
});

export default router;
