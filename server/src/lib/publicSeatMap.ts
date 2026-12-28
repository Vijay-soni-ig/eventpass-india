import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import { PUBLIC_EVENT_STATUSES } from "./eventLifecycle";
import { openGroupId } from "./seatGroups";
import { seatLayoutForEvent, seatMapForEvent, type SeatState } from "./eventSeats";

/**
 * The hall of a public event as a buyer sees it, or null when the event sells no tickets in public. With the link of an
 * open group of friends (`groupToken`), the seats kept for that group are free.
 */
export async function publicSeatMap(eventId: string, groupToken?: string) {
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
  const readAt = Date.now();
  const groupId = await openGroupId(prisma, eventId, groupToken, new Date(readAt));
  const [activeTypes, all, layout] = await Promise.all([
    prisma.eventTicketType.findMany({ where: { eventId, status: "ACTIVE", seats: { some: {} } }, select: { id: true } }),
    seatMapForEvent(prisma, eventId, new Date(), groupId),
    seatLayoutForEvent(prisma, eventId),
  ]);
  const active = new Set(activeTypes.map((type) => type.id));
  // Taken and held look the same to the public; nothing says who holds or owns a seat.
  const seats = all.filter((seat) => active.has(seat.ticketTypeId));
  const hash = createHash("sha1").update(JSON.stringify(layout));
  for (const { state: _state, ...place } of seats) hash.update(JSON.stringify(place));
  const version = hash.digest("base64url");
  // What a group sees is for that group only.
  if (groupId) return { version, seats, layout };
  // Whoever gets this map hears of changes next. An answer kept from before a sale would free the sold seats on it again.
  const kept = states.get(eventId);
  if (!kept || kept.until < readAt + SEAT_STATE_MS) states.set(eventId, { until: readAt + SEAT_STATE_MS, answer: Promise.resolve({ version, states: lettersOf(seats) }) });
  return { version, seats, layout };
}

const LETTERS: Record<SeatState, string> = { available: "a", taken: "t", blocked: "b" };
const lettersOf = (seats: Array<{ state: SeatState }>) => seats.map((seat) => LETTERS[seat.state]).join("");

/** How long one answer serves everyone who is choosing seats for the event. */
export const SEAT_STATE_MS = 2000;
const states = new Map<string, { until: number; answer: Promise<{ version: string; states: string } | null> }>();

/** The same answer for someone with the link of a group of friends; never shared with other buyers. */
export async function groupSeatState(eventId: string, groupToken: string) {
  if (!(await openGroupId(prisma, eventId, groupToken, new Date()))) return publicSeatState(eventId);
  const map = await publicSeatMap(eventId, groupToken);
  return map && { version: map.version, states: lettersOf(map.seats) };
}

/** One letter per seat, in the order of the full map: free, taken or off sale. */
export function publicSeatState(eventId: string, now = Date.now()) {
  const known = states.get(eventId);
  if (known && known.until > now) return known.answer;
  for (const [id, { until }] of states) if (until <= now) states.delete(id);
  const answer = publicSeatMap(eventId).then((map) => map && { version: map.version, states: lettersOf(map.seats) });
  states.set(eventId, { until: now + SEAT_STATE_MS, answer });
  // A failed read is not kept for the next visitor.
  answer.catch(() => { if (states.get(eventId)?.answer === answer) states.delete(eventId); });
  return answer;
}
