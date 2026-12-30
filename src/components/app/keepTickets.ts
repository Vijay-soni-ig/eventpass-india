import { api } from "@/lib/apiClient";
import { keepMapsOf } from "@/lib/nativeApp";
import { mapAnswers } from "@/lib/offlineMap";
import { fromEventTicket, ticketShowsQr, todayInIndia, type EventTicketRow } from "@/lib/myTickets";
import type { PublicEventResponse } from "@/hooks/usePublicEvents";

/** More than anyone carries; a bulk buyer opens the rest once themselves. */
export const MOST_TICKETS = 40;

const quietly = <T,>(work: Promise<T>): Promise<T | null> => work.catch(() => null);

/**
 * Puts every coming ticket, its QR code and its event's hall map on the phone before they are needed, so they open at
 * a gate without internet even when the person never opened them. Asking for an answer is what keeps it (see
 * mobile/web/savedAnswers.ts); one after the other, so it never slows down what is on screen.
 */
export async function keepTickets(): Promise<void> {
  const mine = await quietly(api.get<{ tickets: EventTicketRow[] }>("/api/event-tickets/mine"));
  if (!mine) return;
  const today = todayInIndia();
  const coming = mine.tickets
    .map((row) => ({ row, ticket: fromEventTicket(row, today) }))
    .filter(({ ticket }) => ticket.bucket === "upcoming" && ticketShowsQr(ticket))
    .sort((a, b) => (a.ticket.date ?? "9999").localeCompare(b.ticket.date ?? "9999"))
    .slice(0, MOST_TICKETS);
  for (const { row, ticket } of coming) {
    const path = `/api/event-tickets/${row.id}`;
    await quietly(api.get(path));
    if (!ticket.codeOpensAt) await quietly(api.get(`${path}/qr`));
    if (row.seatLabel) await quietly(api.get(`${path}/seat`));
  }
  const maps: string[] = [];
  for (const eventId of new Set(coming.map(({ row }) => row.eventId))) {
    maps.push(mapAnswers.event(eventId), mapAnswers.sessions(eventId));
    // Told first, so a map is never dropped for the next one while this runs.
    keepMapsOf([...maps]);
    const event = await quietly(api.get<PublicEventResponse>(mapAnswers.event(eventId)));
    await quietly(api.get(mapAnswers.sessions(eventId)));
    if (!event?.linkedExhibitionId) continue;
    maps.push(mapAnswers.exhibition(event.linkedExhibitionId), mapAnswers.floorPlans(event.linkedExhibitionId));
    keepMapsOf([...maps]);
    await quietly(api.get(mapAnswers.exhibition(event.linkedExhibitionId)));
    await quietly(api.get(mapAnswers.floorPlans(event.linkedExhibitionId)));
  }
}
