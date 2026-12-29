import type { Prisma } from "@prisma/client";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { entryCodeOpensAt, entryCodeTimeText } from "./entryCode";
import { renderTicketPdfForId } from "./ticketPdfData";

/** Most PDFs attached to one email. A larger order is still fully available in My tickets. */
export const MAX_PDF_ATTACHMENTS = 10;

/**
 * Queues the "your tickets are confirmed" email and in-app notice for a paid (or free) order.
 * Runs inside the payment transaction, so it commits with the tickets. The idempotency key is the
 * order, so a repeated webhook or retry never sends a second confirmation.
 */
export async function enqueueTicketConfirmation(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
  const tickets = await tx.$queryRawUnsafe<Array<{ id: string; userId: string; eventId: string; eventTitle: string; seatLabel: string | null; guest: boolean; hidden: boolean }>>(
    `SELECT t."id", t."user_id" AS "userId", t."event_id" AS "eventId", e."title" AS "eventTitle", t."seat_label" AS "seatLabel", u."guestSince" IS NOT NULL AS "guest",
            u."emailVerifiedAt" IS NULL AND EXISTS (SELECT 1 FROM "event_counter_sales" s WHERE s."orderId" = t."event_ticket_order_id") AS "hidden"
       FROM "event_tickets" t JOIN "events" e ON e."id" = t."event_id" JOIN "users" u ON u."id" = t."user_id"
      WHERE t."event_ticket_order_id" = $1
      ORDER BY t."created_at" ASC, t."id" ASC`,
    orderId,
  );
  if (tickets.length === 0) return;
  const { userId, eventId, eventTitle, guest, hidden } = tickets[0];
  const many = tickets.length > 1;
  // While the QR code is still to come there is no PDF either, so the email says when to look.
  const codeOpensAt = await entryCodeOpensAt(tickets[0].id, tx);
  const seats = tickets.map((ticket) => ticket.seatLabel).filter((label): label is string => Boolean(label));
  // The same words go to the app, where whoever opened the account reads them. The seat is in the attached PDF.
  const seatText = !hidden && seats.length > 0 ? ` Your ${seats.length === 1 ? "seat" : "seats"}: ${seats.join("; ")}.` : "";
  await enqueueNotificationIntent(
    {
      eventKey: `event-tickets-confirmed:${orderId}`,
      idempotencyKey: `event-tickets-confirmed:${orderId}`,
      eventType: "EVENT_TICKETS_CONFIRMED",
      entityType: "EventTicketOrder",
      entityId: orderId,
      payload: {
        userId,
        eventId,
        eventTitle,
        ticketIds: tickets.map((ticket) => ticket.id).slice(0, MAX_PDF_ATTACHMENTS),
        title: `Your ${many ? "tickets" : "ticket"} for ${eventTitle} ${many ? "are" : "is"} confirmed`,
        message: `Your ${many ? `${tickets.length} tickets` : "ticket"} for ${eventTitle} ${many ? "are" : "is"} confirmed.${seatText} ` +
          (codeOpensAt
            ? `${many ? "Their QR codes appear" : "Its QR code appears"} in My tickets on ${entryCodeTimeText(codeOpensAt)}, which stops copies being sold. Show ${many ? "them" : "it"} at the entrance. `
            : `${many ? "The PDF tickets are" : "The PDF ticket is"} attached to this email. Show the QR code at the entrance. `) +
          (guest
            // Bought at the counter by someone who has never opened an account here.
            ? `To also see ${many ? "them" : "it"} online, choose "Forgot password" on ExhibitTix with this email address and set a password.`
            : hidden
            // Sold at the counter to an address that already has an account, which nobody has confirmed (lib/unprovenEmail.ts).
            ? `To also see ${many ? "them" : "it"} in My tickets, sign in to ExhibitTix and confirm this email address.`
            : `You can also open ${many ? "them" : "it"} any time in My tickets.`),
        actionUrl: guest ? "/forgot-password" : many || hidden ? "/my-tickets" : `/my-tickets/event/${tickets[0].id}`,
      },
    },
    tx,
  );
}

/** PDF attachments for the confirmation email, made fresh at send time. Only the buyer's own active tickets. */
export async function ticketPdfAttachments(
  payload: Record<string, unknown>,
  recipientUserId: string,
): Promise<Array<{ filename: string; content: Buffer }>> {
  const ids = Array.isArray(payload.ticketIds) ? payload.ticketIds.filter((id): id is string => typeof id === "string") : [];
  const files: Array<{ filename: string; content: Buffer }> = [];
  for (const id of ids.slice(0, MAX_PDF_ATTACHMENTS)) {
    const rendered = await renderTicketPdfForId(id, recipientUserId);
    if (rendered?.pdf) files.push({ filename: rendered.fileName, content: rendered.pdf });
  }
  return files;
}
