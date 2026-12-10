import { Router } from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { profileMutationRateLimit } from "../middleware/rateLimit";
import { buildQrPayload, getEventTicketByQrPayload } from "../lib/eventTicketIssuance";

const router = Router();
router.use(requireAuth);

router.get("/mine", async (req, res) => {
  const tickets = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT t."id", t."event_id" AS "eventId", t."event_ticket_order_id" AS "orderId",
      t."event_ticket_type_id" AS "ticketTypeId", t."attendee_name" AS "attendeeName",
      t."attendee_email" AS "attendeeEmail", t."attendee_phone" AS "attendeePhone",
      t."ticket_code" AS "ticketCode", t."status", t."issued_at" AS "issuedAt",
      t."checked_in_at" AS "checkedInAt", t."cancelled_at" AS "cancelledAt", t."refunded_at" AS "refundedAt",
      e."title" AS "eventTitle", e."startDate" AS "eventStartDate", e."endDate" AS "eventEndDate",
      e."venue" AS "venue", e."city" AS "city", e."coverImageUrl" AS "coverImageUrl", e."timezone" AS "timezone",
      tt."name" AS "ticketTypeName", o."quantity" AS "orderQuantity", r."visitDate" AS "visitDate",
      o."totalAmount" AS "orderTotalAmount", o."currency" AS "currency"
      FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id"
      JOIN "event_ticket_types" tt ON tt."id" = t."event_ticket_type_id"
      JOIN "event_ticket_orders" o ON o."id" = t."event_ticket_order_id"
      LEFT JOIN "event_ticket_reservations" r ON r."orderId" = o."id" AND r."eventTicketTypeId" = t."event_ticket_type_id"
      WHERE t."user_id" = $1
      -- Tickets of one order are issued together and share a timestamp; list them in the
      -- event's own ticket type order so the same order always reads the same way.
      ORDER BY t."created_at" DESC, t."event_ticket_order_id", tt."sortOrder" ASC, tt."price" ASC, tt."name" ASC, t."id" ASC`,
    req.user!.id,
  );
  res.json({ tickets });
});

router.get("/:id", async (req, res) => {
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT t."id", t."event_id" AS "eventId", t."event_ticket_order_id" AS "orderId",
      t."event_ticket_type_id" AS "ticketTypeId", t."attendee_name" AS "attendeeName",
      t."attendee_email" AS "attendeeEmail", t."attendee_phone" AS "attendeePhone",
      t."ticket_code" AS "ticketCode", t."status", t."issued_at" AS "issuedAt",
      t."checked_in_at" AS "checkedInAt", t."cancelled_at" AS "cancelledAt", t."refunded_at" AS "refundedAt",
      e."title" AS "eventTitle", e."description" AS "eventDescription", e."startDate" AS "eventStartDate",
      e."endDate" AS "eventEndDate", e."venue" AS "venue", e."city" AS "city", e."coverImageUrl" AS "coverImageUrl",
      e."timezone" AS "timezone", e."refundPolicy" AS "refundPolicy",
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
  res.json({ ticket: rows[0] });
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

router.get("/:id/qr", async (req, res) => {
  const rows = await prisma.$queryRawUnsafe<Array<{ id: string; ticketCode: string; status: string }>>(
    `SELECT "id", "ticket_code" AS "ticketCode", "status" FROM "event_tickets"
      WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    req.params.id,
    req.user!.id,
  );
  const ticket = rows[0];
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });
  if (ticket.status !== "ACTIVE") return res.status(409).json({ error: "This ticket does not have a usable QR code" });
  const payload = buildQrPayload(ticket.id, ticket.ticketCode);
  const qrImage = await QRCode.toDataURL(payload, { errorCorrectionLevel: "M", margin: 1, width: 512 });
  res.json({ ticketId: ticket.id, ticketCode: ticket.ticketCode, payload, qrImage });
});

export async function resolveTicketQrPayload(payload: string) {
  return getEventTicketByQrPayload(payload);
}

export default router;
