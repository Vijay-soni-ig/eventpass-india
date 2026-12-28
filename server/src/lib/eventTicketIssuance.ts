import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { assignSeatsToTickets } from "./eventSeats";
import { seatGroupPaid } from "./seatGroups";

type Db = Prisma.TransactionClient | typeof prisma;

function hashQrToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function qrSigningSecret() {
  // || and not ??: Docker Compose hands over a setting that was left blank as an empty text.
  const secret = process.env.TICKET_QR_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("TICKET_QR_SECRET or JWT_SECRET is required for QR ticket signing");
  return secret;
}

function qrTokenForTicket(id: string, ticketCode: string) {
  return createHmac("sha256", qrSigningSecret()).update(id + "." + ticketCode).digest("base64url");
}

/** A new ticket code and QR hash for a ticket that changes hands, so the giver's QR stops working. */
export function freshTicketQr(ticketId: string) {
  const ticketCode = `ETX-${randomBytes(5).toString("hex").toUpperCase()}`;
  const rawToken = buildQrPayload(ticketId, ticketCode).split(".")[2];
  return { ticketCode, qrTokenHash: hashQrToken(rawToken) };
}

export function buildQrPayload(ticketId: string, ticketCode: string) {
  return `ETX1.${ticketCode}.${qrTokenForTicket(ticketId, ticketCode)}`;
}

export async function issueEventTicketsForPaidOrder(db: Db, orderId: string) {
  // Serialize issuance per order. This makes payment/webhook retries safe even
  // if two verified callbacks race before either transaction commits.
  await db.$queryRawUnsafe(
    `SELECT "id" FROM "event_ticket_orders" WHERE "id" = $1 FOR UPDATE`,
    orderId,
  );

  const orderRows = await db.$queryRawUnsafe<Array<{
    id: string;
    eventId: string;
    userId: string;
    status: string;
  }>>(
    `SELECT o."id", o."eventId", o."userId", o."status"
       FROM "event_ticket_orders" o
      WHERE o."id" = $1`,
    orderId,
  );
  const order = orderRows[0];
  if (!order) throw new Error("EVENT_TICKET_ORDER_NOT_FOUND");
  if (order.status !== "PAID") return [];

  // One reservation per ticket type in the order. Each carries the attendee
  // identity entered during checkout and how many tickets of its type to issue.
  const reservations = await db.$queryRawUnsafe<Array<{
    id: string;
    eventTicketTypeId: string;
    quantity: number;
    attendee_name: string;
    attendee_email: string;
    attendee_phone: string | null;
  }>>(
    `SELECT r."id", r."eventTicketTypeId", r."quantity",
            r."attendeeName" AS "attendee_name",
            r."attendeeEmail" AS "attendee_email",
            r."attendeePhone" AS "attendee_phone"
       FROM "event_ticket_reservations" r
      WHERE r."orderId" = $1
      ORDER BY r."id" ASC`,
    orderId,
  );
  if (reservations.length === 0) throw new Error("EVENT_TICKET_ORDER_NOT_FOUND");

  const existing = await db.$queryRawUnsafe<Array<{ event_ticket_type_id: string }>>(
    `SELECT "event_ticket_type_id" FROM "event_tickets" WHERE "event_ticket_order_id" = $1`,
    orderId,
  );
  const issuedByType = new Map<string, number>();
  for (const row of existing) issuedByType.set(row.event_ticket_type_id, (issuedByType.get(row.event_ticket_type_id) ?? 0) + 1);
  const totalQuantity = reservations.reduce((sum, reservation) => sum + reservation.quantity, 0);
  if (existing.length >= totalQuantity) {
    return db.$queryRawUnsafe(
      `SELECT * FROM "event_tickets" WHERE "event_ticket_order_id" = $1 ORDER BY "created_at" ASC`,
      orderId,
    );
  }

  const tickets: Array<{ id: string; eventId: string; orderId: string; ticketTypeId: string; userId: string; attendeeName: string; attendeeEmail: string; attendeePhone: string | null; ticketCode: string; qrPayload: string; status: string; seatLabel?: string }> = [];
  for (const reservation of reservations) {
    const issuedHere: string[] = [];
    const missing = reservation.quantity - (issuedByType.get(reservation.eventTicketTypeId) ?? 0);
    // The reservation captures the attendee identity entered during checkout.
    // Do not replace it with the purchasing account's profile: one account may
    // legitimately buy tickets for other attendees.
    const attendee = {
      name: reservation.attendee_name,
      email: reservation.attendee_email,
      phone: reservation.attendee_phone,
    };
    // No email address is fine: at the counter a buyer may have none, and gets the ticket on paper.
    if (!attendee.name) throw new Error("EVENT_TICKET_ATTENDEE_NOT_FOUND");

    for (let i = 0; i < missing; i += 1) {
      const id = randomUUID();
      const ticketCode = `ETX-${randomBytes(5).toString("hex").toUpperCase()}`;
      const qrPayload = buildQrPayload(id, ticketCode);
      const rawToken = qrPayload.split(".")[2];
      const qrTokenHash = hashQrToken(rawToken);

      await db.$executeRawUnsafe(
        `INSERT INTO "event_tickets"
          ("id","event_id","event_ticket_order_id","event_ticket_type_id","user_id",
           "attendee_name","attendee_email","attendee_phone","ticket_code","qr_token_hash",
           "status","issued_at","created_at","updated_at")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ACTIVE',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
        id,
        order.eventId,
        order.id,
        reservation.eventTicketTypeId,
        order.userId,
        attendee.name,
        attendee.email,
        attendee.phone,
        ticketCode,
        qrTokenHash,
      );

      issuedHere.push(id);
      tickets.push({
        id,
        eventId: order.eventId,
        orderId: order.id,
        ticketTypeId: reservation.eventTicketTypeId,
        userId: order.userId,
        attendeeName: attendee.name,
        attendeeEmail: attendee.email,
        attendeePhone: attendee.phone,
        ticketCode,
        qrPayload,
        status: "ACTIVE",
      });
    }
    // A seated reservation puts each new ticket in one of the seats it held.
    const seated = await assignSeatsToTickets(db as Prisma.TransactionClient, { reservationId: reservation.id, eventId: order.eventId, ticketTypeId: reservation.eventTicketTypeId, ticketIds: issuedHere, now: new Date() });
    for (const { ticketId, label } of seated.assigned) {
      const ticket = tickets.find((candidate) => candidate.id === ticketId);
      if (ticket) ticket.seatLabel = label;
    }
    if (seated.withoutSeat.length > 0) {
      await logAudit({ actorUserId: null, action: "eventTicket.seat_lost", entityType: "EventTicketOrder", entityId: order.id, metadata: { eventId: order.eventId, ticketIds: seated.withoutSeat } });
      // Tell the organizer's team, so they can give the buyer a seat from the seat map.
      const event = await (db as Prisma.TransactionClient).event.findUnique({ where: { id: order.eventId }, select: { title: true, organizerId: true } });
      if (event?.organizerId) {
        await enqueueNotificationIntent({
          eventKey: `event-seat-lost:${order.id}:${reservation.id}`,
          idempotencyKey: `event-seat-lost:${order.id}:${reservation.id}`,
          eventType: "EVENT_SEAT_LOST",
          entityType: "EventTicketOrder",
          entityId: order.id,
          payload: { organizerId: event.organizerId, eventId: order.eventId, eventTitle: event.title, count: seated.withoutSeat.length, actionUrl: `/organizer/events/${order.eventId}/tickets` },
        }, db as Prisma.TransactionClient);
      }
    }
  }
  // Seats bought through the link of a group of friends: the others now get their full time.
  await seatGroupPaid(db as Prisma.TransactionClient, order, tickets.flatMap((ticket) => (ticket.seatLabel ? [ticket.id] : [])));

  return tickets;
}

const TICKET_COLUMNS = `"id","event_id","event_ticket_order_id","event_ticket_type_id","user_id",
            "attendee_name","attendee_email","attendee_phone","ticket_code","status",
            "issued_at","checked_in_at","cancelled_at","refunded_at","qr_token_hash"`;

const LEGACY_QR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An exhibition ticket QR from before the Event checkout: a bare random UUID, one per group, kept on the group's
 * first ticket as `legacy_qr_code` when the booking was converted (lib/legacyTicketConversion.ts).
 * For entry the group's QR admits its people one scan at a time: it resolves to the next ticket of the order that is
 * not yet used (the first ticket while any is left), so a group of 3 gets in with 3 scans and a 4th says "already
 * checked in". Anything else (lead capture, the ticket page) gets the first ticket, the booker's own.
 */
async function getEventTicketByLegacyQr(code: string, entry: boolean) {
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown> & { id: string }>>(
    entry
      ? `SELECT ${TICKET_COLUMNS.replace(/"([a-z_]+)"/g, 't."$1"')}
           FROM "event_tickets" alias
           JOIN "event_tickets" t ON t."event_ticket_order_id" = alias."event_ticket_order_id"
          WHERE alias."legacy_qr_code" = $1
          ORDER BY (t."status" = 'ACTIVE') DESC, (t."id" = alias."id") DESC, t."created_at", t."id"
          LIMIT 1`
      : `SELECT ${TICKET_COLUMNS} FROM "event_tickets" WHERE "legacy_qr_code" = $1 LIMIT 1`,
    code.toLowerCase(),
  );
  return rows[0] ?? null;
}

/**
 * The ticket a scanned QR stands for: a signed `ETX1.` payload, or an old exhibition booking's UUID (see
 * getEventTicketByLegacyQr; pass `entry` when the scan is to let someone in).
 */
export async function getEventTicketByQrPayload(qrPayload: string, options: { entry?: boolean } = {}) {
  if (LEGACY_QR.test(qrPayload)) return getEventTicketByLegacyQr(qrPayload, options.entry ?? false);
  const parts = qrPayload.split(".");
  if (parts.length !== 3 || parts[0] !== "ETX1") return null;
  const [, ticketCode, rawToken] = parts;
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown> & { id: string; qr_token_hash: string }>>(
    `SELECT "id","event_id","event_ticket_order_id","event_ticket_type_id","user_id",
            "attendee_name","attendee_email","attendee_phone","ticket_code","status",
            "issued_at","checked_in_at","cancelled_at","refunded_at","qr_token_hash"
       FROM "event_tickets"
      WHERE "ticket_code" = $1
      LIMIT 1`,
    ticketCode,
  );
  const ticket = rows[0];
  if (!ticket) return null;
  if (!rawToken) return null;
  const suppliedHash = Buffer.from(hashQrToken(rawToken));
  const storedHash = Buffer.from(ticket.qr_token_hash);
  if (suppliedHash.length !== storedHash.length || !timingSafeEqual(suppliedHash, storedHash)) return null;
  return ticket;
}
