import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import { PUBLIC_EVENT_STATUSES } from "./eventLifecycle";
import { seatLayoutForEvent, seatMapForEvent, type SeatState } from "./eventSeats";

/** The hall of a public event as a buyer sees it, or null when the event sells no tickets in public. */
export async function publicSeatMap(eventId: string) {
  const event = await prisma.event.findFirst({
    where: {
      id: eventId,
      status: { in: [...PUBLIC_EVENT_STATUSES] },
      visibility: "public",
      archivedAt: null,
      moduleEnablements: { some: { moduleType: "TICKETING", enabled: true } },
    },
    select: { id: true },
  });
  if (!event) return null;
  const [activeTypes, all, layout] = await Promise.all([
    prisma.eventTicketType.findMany({ where: { eventId, status: "ACTIVE", seats: { some: {} } }, select: { id: true } }),
    seatMapForEvent(prisma, eventId, new Date()),
    seatLayoutForEvent(prisma, eventId),
  ]);
  const active = new Set(activeTypes.map((type) => type.id));
  // Taken and held look the same to the public; nothing says who holds or owns a seat.
  const seats = all.filter((seat) => active.has(seat.ticketTypeId));
  const hash = createHash("sha1").update(JSON.stringify(layout));
  for (const { state: _state, ...place } of seats) hash.update(JSON.stringify(place));
  return { version: hash.digest("base64url"), seats, layout };
}

const LETTERS: Record<SeatState, string> = { available: "a", taken: "t", blocked: "b" };

/** How long one answer serves everyone who is choosing seats for the event. */
export const SEAT_STATE_MS = 2000;
const states = new Map<string, { until: number; answer: Promise<{ version: string; states: string } | null> }>();

/** One letter per seat, in the order of the full map: free, taken or off sale. */
export function publicSeatState(eventId: string, now = Date.now()) {
  const known = states.get(eventId);
  if (known && known.until > now) return known.answer;
  for (const [id, { until }] of states) if (until <= now) states.delete(id);
  const answer = publicSeatMap(eventId).then((map) => map && { version: map.version, states: map.seats.map((seat) => LETTERS[seat.state]).join("") });
  states.set(eventId, { until: now + SEAT_STATE_MS, answer });
  // A failed read is not kept for the next visitor.
  answer.catch(() => { if (states.get(eventId)?.answer === answer) states.delete(eventId); });
  return answer;
}
