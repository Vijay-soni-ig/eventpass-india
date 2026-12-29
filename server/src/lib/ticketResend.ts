import { prisma } from "./prisma";
import { entryCodeOpensAt } from "./entryCode";
import { isUndeliverableEmail } from "./counterHolder";
import { enqueueNotificationIntent } from "./notificationOutboxService";

export type ResendResult = { ok: true } | { ok: false; reason: "not_found" | "not_active" | "event_over" | "no_email" | "code_later" | "throttled" };

/**
 * Sends the ticket's PDF and QR to the account that holds it, again. It goes to the holder's own
 * account email (never an address typed into the request), only for an unused ticket of an event
 * that is still on, and at most once an hour per ticket so it can't be used to flood a mailbox.
 * Uses the same email as the purchase confirmation, so the PDF is rendered fresh at send time.
 */
export async function queueTicketResend(ticketId: string, scope: { holderUserId?: string; organizerIds?: string[] }, now = Date.now()): Promise<ResendResult> {
  const rows = await prisma.$queryRaw<Array<{ id: string; user_id: string; status: string; event_id: string; title: string; event_status: string; archived_at: Date | null; end_date: Date | null; organizer_id: string; email: string; hidden: boolean }>>`
    SELECT t.id, t.user_id, t.status::text AS status, t.event_id, e.title, e.status::text AS event_status,
           e."archivedAt" AS archived_at, e."endDate" AS end_date, e."organizerId" AS organizer_id, u.email,
           u."emailVerifiedAt" IS NULL AND u."guestSince" IS NULL
             AND (o."userId" <> t.user_id OR EXISTS (SELECT 1 FROM event_counter_sales s WHERE s."orderId" = o.id)) AS hidden
      FROM event_tickets t JOIN events e ON e.id = t.event_id JOIN users u ON u.id = t.user_id
      JOIN event_ticket_orders o ON o.id = t.event_ticket_order_id
     WHERE t.id = ${ticketId}
  `;
  const ticket = rows[0];
  if (!ticket) return { ok: false, reason: "not_found" };
  if (scope.holderUserId && ticket.user_id !== scope.holderUserId) return { ok: false, reason: "not_found" };
  if (scope.organizerIds && !scope.organizerIds.includes(ticket.organizer_id)) return { ok: false, reason: "not_found" };
  if (ticket.status !== "ACTIVE") return { ok: false, reason: "not_active" };
  const ended = ticket.end_date && new Date(ticket.end_date).getTime() + 86_400_000 < now;
  if (ticket.archived_at || ticket.event_status === "CANCELLED" || ticket.event_status === "COMPLETED" || ended) return { ok: false, reason: "event_over" };

  if (isUndeliverableEmail(ticket.email)) return { ok: false, reason: "no_email" };

  if (await entryCodeOpensAt(ticket.id, prisma, new Date(now))) return { ok: false, reason: "code_later" };

  const bucket = Math.floor(now / 3_600_000);
  const key = `event-tickets-resend:${ticket.id}:${bucket}`;
  const queued = await enqueueNotificationIntent({
    eventKey: key,
    idempotencyKey: key,
    eventType: "EVENT_TICKETS_CONFIRMED",
    entityType: "EventTicket",
    entityId: ticket.id,
    payload: {
      userId: ticket.user_id,
      eventId: ticket.event_id,
      eventTitle: ticket.title,
      ticketIds: [ticket.id],
      title: `Your ticket for ${ticket.title}, again`,
      message: `Here is your ticket for ${ticket.title} again. The PDF ticket is attached to this email. Show the QR code at the entrance. ${ticket.hidden ? "To also see it in My tickets, sign in to ExhibitTix and confirm this email address." : "You can also open it any time in My tickets."}`,
      actionUrl: ticket.hidden ? "/my-tickets" : `/my-tickets/event/${ticket.id}`,
    },
  });
  return queued.created ? { ok: true } : { ok: false, reason: "throttled" };
}

export const RESEND_MESSAGES: Record<Exclude<ResendResult, { ok: true }>["reason"], string> = {
  not_found: "Ticket not found",
  not_active: "Only a ticket that hasn't been used, cancelled or refunded can be sent again.",
  event_over: "This event is over or cancelled, so its tickets can't be sent again.",
  no_email: "This ticket was sold at the counter without an email address, so there is nowhere to send it. Print it again from the counter.",
  code_later: "The QR code of this ticket appears closer to the event. It can be emailed from then on.",
  throttled: "We already sent this ticket in the last hour. Check your inbox and spam folder, then try again later.",
};
