import { prisma } from "./prisma";
import { isAfterLastDay } from "./eventDays";

/**
 * Why an event can't be archived right now, or null when it can. The door refuses tickets of an archived event,
 * so archiving one that people still hold tickets or paid stalls for would turn them away without a word or a
 * refund. Cancelling the event is the step that tells and refunds them; after that, or once it is over, it can go.
 */
export async function archiveBlocker(eventId: string): Promise<string | null> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { status: true, startDate: true, endDate: true, timezone: true, exhibition: { select: { id: true } } },
  });
  if (!event || event.status === "CANCELLED" || event.status === "COMPLETED") return null;
  const lastDay = event.endDate ?? event.startDate;
  if (lastDay && isAfterLastDay(lastDay, new Date(), event.timezone)) return null;

  const [tickets, stalls] = await Promise.all([
    prisma.eventTicket.count({ where: { eventId, status: { in: ["ACTIVE", "USED"] } } }),
    event.exhibition ? prisma.stallBooking.count({ where: { exhibitionId: event.exhibition.id, paymentStatus: { in: ["paid", "partially_refunded"] } } }) : 0,
  ]);
  const held: string[] = [];
  if (tickets > 0) held.push(`${tickets} ${tickets === 1 ? "ticket" : "tickets"}`);
  if (stalls > 0) held.push(`${stalls} booked ${stalls === 1 ? "stall" : "stalls"}`);
  if (held.length === 0) return null;
  return `This event still has ${held.join(" and ")}, and archiving it would turn those people away at the door. Cancel the event first, so everyone is told and refunded, or archive it after it ends.`;
}
