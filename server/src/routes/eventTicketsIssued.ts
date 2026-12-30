import { Router } from "express";
import { eventStartInstant, refundWindowOf } from "../lib/refundWindow";
import { googleWalletConfigFromEnv, googleWalletSaveUrl } from "../lib/googleWallet";
import QRCode from "qrcode";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { ownHallRateLimit, ownSeatRateLimit, profileMutationRateLimit, ticketPdfRateLimit } from "../middleware/rateLimit";
import { renderTicketPdfForId } from "../lib/ticketPdfData";
import { ticketShowsQr } from "../lib/eventDays";
import { buildQrPayload, freshTicketQr, getEventTicketByQrPayload } from "../lib/eventTicketIssuance";
import { entryCodeOpensAt, entryCodeTimeText, listedCodeOpensAt } from "../lib/entryCode";
import { ticketSeat } from "../lib/ticketSeat";
import { emailProven, hiddenTicketCount, ownTickets, UNPROVEN_EMAIL_TICKET } from "../lib/unprovenEmail";
import { changeSeats, SEAT_CHANGE_REFUSALS, seatChangeHall, SeatChangeError, seatChangeOffer } from "../lib/ticketSeatChange";
import { SeatMoveError } from "../lib/ticketSeatMoves";
import { RESEND_MESSAGES, queueTicketResend } from "../lib/ticketResend";
import { enqueueNotificationIntent } from "../lib/notificationOutboxService";

const router = Router();
router.use(requireAuth);

const codeNotYet = (opensAt: Date) => ({ error: { code: "ENTRY_CODE_LATER", message: `Your QR code appears on ${entryCodeTimeText(opensAt)}.`, opensAt } });

/** The gate turns a ticket away while its money is being returned, so the holder's screens must not call it valid. */
const REFUND_IN_PROGRESS = `EXISTS (SELECT 1 FROM "refunds" rf WHERE rf."paymentId" = o."paymentId"
        AND rf."status" IN ('REQUESTED', 'PROCESSING') AND (rf."eventTicketId" IS NULL OR rf."eventTicketId" = t."id"))`;

/** Every route about one ticket: see lib/unprovenEmail.ts. A ticket that is not theirs is answered by the route itself. */
router.param("id", (req, res, next, id: string) => {
  const user = req.user!;
  if (emailProven(user)) return next();
  prisma.eventTicket.findFirst({ where: { id, userId: user.id, NOT: ownTickets(user) }, select: { id: true } })
    .then((hidden) => (hidden ? res.status(403).json(UNPROVEN_EMAIL_TICKET) : next()))
    .catch(next);
});

router.get("/mine", async (req, res) => {
  // ?eventId= narrows the list to one event (the event page's "You're going" card).
  const eventId = typeof req.query.eventId === "string" && req.query.eventId.trim() ? req.query.eventId.trim() : null;
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown> & { codeTiming: { hours: number | null; startTime: string | null; counter: boolean }; status: string; visitDate: Date | null; eventStartDate: Date | null; timezone: string }>>(
    `SELECT t."id", t."event_id" AS "eventId", t."event_ticket_order_id" AS "orderId",
      t."event_ticket_type_id" AS "ticketTypeId", t."attendee_name" AS "attendeeName",
      t."attendee_email" AS "attendeeEmail", t."attendee_phone" AS "attendeePhone",
      t."ticket_code" AS "ticketCode", t."seat_label" AS "seatLabel", t."status", t."issued_at" AS "issuedAt",
      t."checked_in_at" AS "checkedInAt", t."cancelled_at" AS "cancelledAt", t."refunded_at" AS "refundedAt",
      ${REFUND_IN_PROGRESS} AS "refundInProgress",
      e."title" AS "eventTitle", e."startDate" AS "eventStartDate", e."endDate" AS "eventEndDate",
      e."venue" AS "venue", e."city" AS "city", e."coverImageUrl" AS "coverImageUrl", e."timezone" AS "timezone",
      tt."name" AS "ticketTypeName", o."quantity" AS "orderQuantity", r."visitDate" AS "visitDate",
      o."totalAmount" AS "orderTotalAmount", o."currency" AS "currency",
      jsonb_build_object('hours', e."entry_code_hours", 'startTime', e."startTime",
        'counter', EXISTS (SELECT 1 FROM "event_counter_sales" s WHERE s."orderId" = o."id")) AS "codeTiming"
      FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id"
      JOIN "event_ticket_types" tt ON tt."id" = t."event_ticket_type_id"
      JOIN "event_ticket_orders" o ON o."id" = t."event_ticket_order_id"
      LEFT JOIN "event_ticket_reservations" r ON r."orderId" = o."id" AND r."eventTicketTypeId" = t."event_ticket_type_id"
      WHERE t."user_id" = $1 AND ($2::text IS NULL OR t."event_id" = $2)
        AND ($3::boolean OR (o."userId" = t."user_id" AND NOT EXISTS (SELECT 1 FROM "event_counter_sales" s WHERE s."orderId" = o."id")))
      -- Tickets of one order are issued together and share a timestamp; list them in the
      -- event's own ticket type order so the same order always reads the same way.
      ORDER BY t."created_at" DESC, t."event_ticket_order_id", tt."sortOrder" ASC, tt."price" ASC, tt."name" ASC, t."id" ASC`,
    req.user!.id,
    eventId,
    emailProven(req.user!),
  );
  const tickets = rows.map(({ codeTiming, ...ticket }) => ({
    ...ticket,
    // Set while the organizer keeps the QR code back until closer to the event.
    entryCodeOpensAt: listedCodeOpensAt({ ...codeTiming, status: ticket.status, startDate: ticket.visitDate ?? ticket.eventStartDate, timezone: ticket.timezone }),
  }));
  res.json({ tickets, hiddenUntilEmailConfirmed: await hiddenTicketCount(prisma, req.user!, eventId) });
});

// An old exhibition ticket link (/my-tickets/<booking id>) still works: the booking was converted into an Event
// ticket order (lib/legacyTicketConversion.ts), and this names the buyer's first ticket on it. Someone else's
// booking id is indistinguishable from an unknown one.
router.get("/from-booking/:bookingId", async (req, res) => {
  const order = await prisma.eventTicketOrder.findFirst({
    where: { legacyTicketBookingId: req.params.bookingId, userId: req.user!.id },
    select: { id: true, tickets: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1, select: { id: true } } },
  });
  if (!order) return res.status(404).json({ error: "Ticket not found" });
  res.json({ orderId: order.id, ticketId: order.tickets[0]?.id ?? null });
});

router.get("/:id", async (req, res) => {
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT t."id", t."event_id" AS "eventId", t."event_ticket_order_id" AS "orderId",
      t."event_ticket_type_id" AS "ticketTypeId", t."attendee_name" AS "attendeeName",
      t."attendee_email" AS "attendeeEmail", t."attendee_phone" AS "attendeePhone",
      t."ticket_code" AS "ticketCode", t."seat_label" AS "seatLabel", t."status", t."issued_at" AS "issuedAt",
      t."checked_in_at" AS "checkedInAt", t."cancelled_at" AS "cancelledAt", t."refunded_at" AS "refundedAt",
      ${REFUND_IN_PROGRESS} AS "refundInProgress",
      e."title" AS "eventTitle", e."description" AS "eventDescription", e."startDate" AS "eventStartDate",
      e."endDate" AS "eventEndDate", e."venue" AS "venue", e."city" AS "city", e."coverImageUrl" AS "coverImageUrl",
      e."timezone" AS "timezone", e."refundPolicy" AS "refundPolicy", e."refundCutoffHours" AS "refundCutoffHours",
      e."startTime" AS "startTime", e."endTime" AS "endTime",
      e."attendanceMode"::text AS "attendanceMode", e."onlineJoinUrl" AS "onlineJoinUrl",
      tt."name" AS "ticketTypeName", tt."description" AS "ticketTypeDescription",
      o."status" AS "orderStatus", r."visitDate" AS "visitDate", o."totalAmount" AS "orderTotalAmount", o."currency" AS "currency"
      FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id"
      JOIN "event_ticket_types" tt ON tt."id" = t."event_ticket_type_id"
      JOIN "event_ticket_orders" o ON o."id" = t."event_ticket_order_id"
      LEFT JOIN "event_ticket_reservations" r ON r."orderId" = o."id" AND r."eventTicketTypeId" = t."event_ticket_type_id"
      WHERE t."id" = $1 AND t."user_id" = $2 LIMIT 1`,
    req.params.id,
    req.user!.id,
  );
  if (!rows[0]) return res.status(404).json({ error: "Ticket not found" });
  // The join link is for holders of a ticket that still counts; a cancelled or refunded one does not get it.
  const ticket = rows[0];
  if (ticket.status === "CANCELLED" || ticket.status === "REFUNDED") ticket.onlineJoinUrl = null;
  // Where the organizer's refund cutoff stands, so the ticket screen can say it before the visitor asks.
  const window = refundWindowOf({
    startDate: ticket.eventStartDate as Date | null,
    startTime: ticket.startTime as string | null,
    timezone: ticket.timezone as string | null,
    refundCutoffHours: ticket.refundCutoffHours as number | null,
  });
  ticket.refundClosesAt = window.closesAt;
  ticket.refundWindowOpen = window.open;
  // Whether this server can make wallet passes at all; the ticket page also needs a usable QR code to offer one.
  ticket.googleWalletAvailable = googleWalletConfigFromEnv() !== null;
  ticket.entryCodeOpensAt = await entryCodeOpensAt(req.params.id);
  const offer = await seatChangeOffer(req.params.id, req.user!.id);
  ticket.seatChange = offer && { allowed: offer.allowed, message: offer.message, closesAt: offer.closesAt };
  res.json({ ticket });
});

/** Where the seat of this ticket is in the hall. Null for a ticket without a seat, or one that no longer counts. */
router.get("/:id/seat", ownHallRateLimit, async (req, res) => {
  res.json({ seat: await ticketSeat(req.params.id, req.user!.id) });
});

/** The hall and this visitor's own tickets, to choose another seat. */
router.get("/:id/seat-change", ownHallRateLimit, async (req, res) => {
  const hall = await seatChangeHall(req.params.id, req.user!.id);
  if (!hall) return res.status(404).json({ error: "This ticket has no seat to change" });
  res.json(hall);
});

const seatChangeSchema = z.object({
  moves: z.array(z.object({ ticketId: z.string().uuid(), seatId: z.string().uuid() })).min(1, "Choose a new seat").max(50),
});

/** Moves one or more tickets of one booking to other seats of the same ticket type: all of them or none. */
router.post("/:id/seat-change", ownSeatRateLimit, async (req, res) => {
  const parsed = seatChangeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const { eventId, moved } = await changeSeats(req.params.id, req.user!.id, parsed.data.moves);
    for (const one of moved) {
      await logAudit({ actorUserId: req.user!.id, action: "eventTicket.seat_changed_by_holder", entityType: "EventTicket", entityId: one.ticketId, metadata: { eventId, from: one.previous, to: one.label } });
    }
    return res.json({ tickets: moved.map(({ ticketId, label }) => ({ ticketId, seatLabel: label })) });
  } catch (error) {
    if (error instanceof SeatChangeError) {
      return error.code === "NOT_FOUND" ? res.status(404).json({ error: "Ticket not found" }) : res.status(409).json({ error: SEAT_CHANGE_REFUSALS[error.code], code: error.code });
    }
    if (error instanceof SeatMoveError) return res.status(error.code.endsWith("_NOT_FOUND") ? 404 : 409).json({ error: error.message, code: error.code });
    throw error;
  }
});

/** Lost the confirmation email? Sends the ticket's PDF to the account that holds it. */
router.post("/:id/resend", ticketPdfRateLimit, async (req, res) => {
  const result = await queueTicketResend(req.params.id, { holderUserId: req.user!.id });
  if (!result.ok) {
    const status = result.reason === "not_found" ? 404 : result.reason === "throttled" ? 429 : 409;
    return res.status(status).json({ error: RESEND_MESSAGES[result.reason], code: `TICKET_RESEND_${result.reason.toUpperCase()}` });
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventTicket.resent", entityType: "EventTicket", entityId: req.params.id, metadata: { by: "holder" } });
  res.status(202).json({ message: "We've emailed your ticket." });
});

const holderSchema = z.object({
  attendeeName: z.string().trim().min(2, "Enter the guest's full name").max(200),
  attendeeEmail: z.string().trim().toLowerCase().email("Enter a valid email address").max(254).optional(),
});

/**
 * The buyer names the person a ticket is for. Several tickets bought in one
 * order all start with the buyer's name; this puts each guest's own name on
 * theirs, so the organizer's visitor list and the gate's search find them.
 * The QR code is tied to the ticket, not the name, so it does not change.
 * Only an unused ticket of an event that is still on can be renamed.
 */
router.patch("/:id/holder", profileMutationRateLimit, async (req, res) => {
  const parsed = holderSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid details" });

  const result = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string; status: string; attendee_name: string; attendee_email: string; event_status: string; archived_at: Date | null; end_date: Date | null }>>`
      SELECT t.id, t.status::text AS status, t.attendee_name, t.attendee_email,
             e.status::text AS event_status, e."archivedAt" AS archived_at, e."endDate" AS end_date
        FROM event_tickets t
        JOIN events e ON e.id = t.event_id
       WHERE t.id = ${req.params.id} AND t.user_id = ${req.user!.id}
       FOR UPDATE OF t
    `;
    const ticket = rows[0];
    if (!ticket) return { kind: "not_found" as const };
    if (ticket.status !== "ACTIVE") return { kind: "not_active" as const };
    const ended = ticket.end_date && new Date(ticket.end_date).getTime() + 86_400_000 < Date.now();
    if (ticket.archived_at || ticket.event_status === "CANCELLED" || ticket.event_status === "COMPLETED" || ended) return { kind: "event_over" as const };
    const updated = await tx.eventTicket.update({
      where: { id: ticket.id },
      data: { attendeeName: parsed.data.attendeeName, ...(parsed.data.attendeeEmail ? { attendeeEmail: parsed.data.attendeeEmail } : {}) },
      select: { id: true, attendeeName: true, attendeeEmail: true },
    });
    return { kind: "ok" as const, before: { name: ticket.attendee_name, email: ticket.attendee_email }, ticket: updated };
  });

  if (result.kind === "not_found") return res.status(404).json({ error: "Ticket not found" });
  if (result.kind === "not_active") return res.status(409).json({ error: "Only a ticket that hasn't been used, cancelled or refunded can be given to someone else" });
  if (result.kind === "event_over") return res.status(409).json({ error: "This event is over or cancelled, so its tickets can't be changed" });
  await logAudit({
    actorUserId: req.user!.id,
    action: "eventTicket.holder_changed",
    entityType: "EventTicket",
    entityId: result.ticket.id,
    metadata: { fromName: result.before.name, toName: result.ticket.attendeeName, emailChanged: result.before.email !== result.ticket.attendeeEmail },
  });
  return res.json({ ticket: result.ticket });
});

/** A ticket can be passed on this many times, so it can't be traded around indefinitely. */
export const MAX_TICKET_TRANSFERS = 3;

const transferSchema = z.object({ email: z.string().trim().toLowerCase().email("Enter the email address they signed up with").max(254) });

/**
 * The holder gives an unused ticket to another EventPass account, found by email. The ticket
 * moves to them in one step and gets a new QR code, so the giver's copy (or a screenshot of it)
 * stops working. The recipient needs an account because the ticket lives in My tickets.
 */
router.post("/:id/transfer", profileMutationRateLimit, async (req, res) => {
  const parsed = transferSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Enter the email address they signed up with" });
  const giver = req.user!;
  const giverName = (giver.fullName?.trim() || giver.email.split("@")[0]);
  if (parsed.data.email === giver.email.toLowerCase()) return res.status(400).json({ error: "That's your own email address" });

  const recipient = await prisma.user.findFirst({
    where: { email: { equals: parsed.data.email, mode: "insensitive" }, suspended: false },
    select: { id: true, fullName: true, email: true, emailVerifiedAt: true },
  });
  const toName = recipient?.fullName?.trim() || recipient?.email.split("@")[0] || "";
  const noAccount = { error: "There is no ExhibitTix account with that email. Ask them to sign up with it first, then try again." };
  if (!recipient) return res.status(404).json(noAccount);

  const result = await prisma.$transaction(async (tx) => {
    // An account that has changed its address since must not get a ticket meant for the old one.
    const [there] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "users" WHERE "id" = ${recipient.id} AND "email" = ${recipient.email} FOR KEY SHARE`;
    if (!there) return { kind: "recipient_gone" as const };
    const rows = await tx.$queryRaw<Array<{ id: string; status: string; attendee_name: string; event_id: string; event_title: string; event_status: string; archived_at: Date | null; end_date: Date | null }>>`
      SELECT t.id, t.status::text AS status, t.attendee_name, t.event_id, e.title AS event_title,
             e.status::text AS event_status, e."archivedAt" AS archived_at, e."endDate" AS end_date
        FROM event_tickets t
        JOIN events e ON e.id = t.event_id
       WHERE t.id = ${req.params.id} AND t.user_id = ${giver.id}
       FOR UPDATE OF t
    `;
    const ticket = rows[0];
    if (!ticket) return { kind: "not_found" as const };
    if (ticket.status !== "ACTIVE") return { kind: "not_active" as const };
    const ended = ticket.end_date && new Date(ticket.end_date).getTime() + 86_400_000 < Date.now();
    if (ticket.archived_at || ticket.event_status === "CANCELLED" || ticket.event_status === "COMPLETED" || ended) return { kind: "event_over" as const };
    // Someone else must not receive a ticket whose money is already going back to the buyer.
    const refunding = await tx.refund.count({
      where: { status: { in: ["REQUESTED", "PROCESSING"] }, payment: { eventTicketOrder: { tickets: { some: { id: ticket.id } } } }, OR: [{ eventTicketId: null }, { eventTicketId: ticket.id }] },
    });
    if (refunding > 0) return { kind: "refunding" as const };
    if ((await tx.eventTicketTransfer.count({ where: { eventTicketId: ticket.id } })) >= MAX_TICKET_TRANSFERS) return { kind: "limit" as const };

    const qr = freshTicketQr(ticket.id);
    await tx.eventTicket.update({
      where: { id: ticket.id },
      data: { userId: recipient.id, attendeeName: toName, attendeeEmail: recipient.email, attendeePhone: null, ...qr },
    });
    await tx.eventTicketTransfer.create({
      data: { eventTicketId: ticket.id, fromUserId: giver.id, toUserId: recipient.id, fromName: ticket.attendee_name, toName, toEmail: recipient.email },
    });
    return { kind: "ok" as const, ticketId: ticket.id, eventId: ticket.event_id, eventTitle: ticket.event_title };
  });

  if (result.kind === "recipient_gone") return res.status(404).json(noAccount);
  if (result.kind === "not_found") return res.status(404).json({ error: "Ticket not found" });
  if (result.kind === "not_active") return res.status(409).json({ error: "Only a ticket that hasn't been used, cancelled or refunded can be given to someone else" });
  if (result.kind === "event_over") return res.status(409).json({ error: "This event is over or cancelled, so its tickets can't be changed" });
  if (result.kind === "refunding") return res.status(409).json({ error: "This ticket is being refunded, so it can't be given to someone else" });
  if (result.kind === "limit") return res.status(409).json({ error: `This ticket has already been passed on ${MAX_TICKET_TRANSFERS} times and can't be transferred again` });

  await logAudit({
    actorUserId: giver.id,
    action: "eventTicket.transferred",
    entityType: "EventTicket",
    entityId: result.ticketId,
    metadata: { toUserId: recipient.id },
  });
  await enqueueNotificationIntent({
    eventKey: `event-ticket-received:${result.ticketId}`,
    idempotencyKey: `event-ticket-received:${result.ticketId}:${recipient.id}:${Date.now()}`,
    eventType: "EVENT_TICKET_RECEIVED",
    entityType: "EventTicket",
    entityId: result.ticketId,
    payload: {
      userId: recipient.id,
      eventId: result.eventId,
      eventTitle: result.eventTitle,
      title: "A ticket was sent to you",
      message: `${giverName} sent you a ticket for ${result.eventTitle}. ${emailProven(recipient) ? "You'll find it in My tickets." : "Confirm your email address on ExhibitTix, then you'll find it in My tickets."}`,
      actionUrl: emailProven(recipient) ? `/my-tickets/event/${result.ticketId}` : "/my-tickets",
      whatsappParameters: [giverName, result.eventTitle],
    },
  }).catch(() => undefined);
  return res.json({ transferred: true, toName });
});

router.get("/:id/qr", async (req, res) => {
  const rows = await prisma.$queryRawUnsafe<Array<{ id: string; ticketCode: string; status: string; lastDay: Date | null; timezone: string }>>(
    `SELECT t."id", t."ticket_code" AS "ticketCode", t."status",
       COALESCE(r."visitDate", e."endDate", e."startDate") AS "lastDay", e."timezone" AS "timezone"
      FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id"
      LEFT JOIN "event_ticket_reservations" r ON r."orderId" = t."event_ticket_order_id" AND r."eventTicketTypeId" = t."event_ticket_type_id"
      WHERE t."id" = $1 AND t."user_id" = $2 LIMIT 1`,
    req.params.id,
    req.user!.id,
  );
  const ticket = rows[0];
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });
  if (!ticketShowsQr(ticket.status, ticket.lastDay, new Date(), ticket.timezone)) return res.status(409).json({ error: "This ticket does not have a usable QR code" });
  const opensAt = await entryCodeOpensAt(ticket.id);
  if (opensAt) return res.status(409).json(codeNotYet(opensAt));
  const payload = buildQrPayload(ticket.id, ticket.ticketCode);
  const qrImage = await QRCode.toDataURL(payload, { errorCorrectionLevel: "M", margin: 1, width: 512 });
  res.json({ ticketId: ticket.id, ticketCode: ticket.ticketCode, payload, qrImage });
});

/**
 * "Add to Google Wallet": a signed save link for the ticket's owner, under the same rule as its QR code. The pass
 * carries the same QR payload, so a ticket transferred later stops opening the door from the old holder's wallet.
 */
router.get("/:id/google-wallet", ticketPdfRateLimit, async (req, res) => {
  const config = googleWalletConfigFromEnv();
  if (!config) return res.status(503).json({ error: "Google Wallet isn't set up on this site yet." });
  const rows = await prisma.$queryRawUnsafe<Array<{
    id: string; ticketCode: string; status: string; attendeeName: string; seatLabel: string | null; ticketTypeName: string;
    eventId: string; eventTitle: string; venue: string | null; city: string | null; startDate: Date | null; endDate: Date | null;
    startTime: string | null; endTime: string | null; timezone: string; visitDate: Date | null; organizerName: string;
  }>>(
    `SELECT t."id", t."ticket_code" AS "ticketCode", t."status", t."attendee_name" AS "attendeeName", t."seat_label" AS "seatLabel",
       tt."name" AS "ticketTypeName", e."id" AS "eventId", e."title" AS "eventTitle", e."venue", e."city",
       e."startDate" AS "startDate", e."endDate" AS "endDate", e."startTime" AS "startTime", e."endTime" AS "endTime",
       e."timezone" AS "timezone", r."visitDate" AS "visitDate", org."name" AS "organizerName"
      FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id"
      JOIN "event_ticket_types" tt ON tt."id" = t."event_ticket_type_id"
      JOIN "organizers" org ON org."id" = e."organizerId"
      LEFT JOIN "event_ticket_reservations" r ON r."orderId" = t."event_ticket_order_id" AND r."eventTicketTypeId" = t."event_ticket_type_id"
      WHERE t."id" = $1 AND t."user_id" = $2 LIMIT 1`,
    req.params.id,
    req.user!.id,
  );
  const ticket = rows[0];
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });
  const firstDay = ticket.visitDate ?? ticket.startDate;
  const lastDay = ticket.visitDate ?? ticket.endDate ?? ticket.startDate;
  if (!ticketShowsQr(ticket.status, lastDay, new Date(), ticket.timezone)) return res.status(409).json({ error: "This ticket does not have a usable QR code" });
  const opensAt = await entryCodeOpensAt(ticket.id);
  if (opensAt) return res.status(409).json(codeNotYet(opensAt));
  const startsAt = eventStartInstant({ startDate: firstDay, startTime: ticket.startTime, timezone: ticket.timezone });
  const endsAt = eventStartInstant({ startDate: lastDay, startTime: ticket.endTime ?? "23:59", timezone: ticket.timezone });
  const url = googleWalletSaveUrl(config, {
    id: ticket.id,
    ticketCode: ticket.ticketCode,
    qrPayload: buildQrPayload(ticket.id, ticket.ticketCode),
    attendeeName: ticket.attendeeName,
    ticketTypeName: ticket.ticketTypeName,
    seatLabel: ticket.seatLabel,
    eventId: ticket.eventId,
    eventTitle: ticket.eventTitle,
    venue: ticket.venue,
    city: ticket.city,
    startsAt: startsAt?.toISOString() ?? null,
    endsAt: endsAt && startsAt && endsAt > startsAt ? endsAt.toISOString() : null,
    organizerName: ticket.organizerName,
  });
  res.setHeader("Cache-Control", "private, no-store");
  return res.json({ url });
});

// The ticket as a PDF for its owner, under the same rule as its QR code (lib/eventDays.ts ticketShowsQr).
router.get("/:id/pdf", ticketPdfRateLimit, async (req, res) => {
  const result = await renderTicketPdfForId(req.params.id, req.user!.id);
  if (!result) return res.status(404).json({ error: "Ticket not found" });
  if (result.codeOpensAt) return res.status(409).json(codeNotYet(result.codeOpensAt));
  if (!result.pdf) return res.status(409).json({ error: "This ticket does not have a usable PDF" });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${result.fileName}"`);
  res.setHeader("Cache-Control", "private, no-store");
  return res.send(result.pdf);
});

export async function resolveTicketQrPayload(payload: string) {
  return getEventTicketByQrPayload(payload);
}

export default router;
