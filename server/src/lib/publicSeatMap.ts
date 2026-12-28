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
  // Whoever gets this map hears of changes next. An answer kept from before a sale would free the sold seats on it again.
  const key = stateKey(eventId, groupId);
  const kept = states.get(key);
  if (!kept || kept.until < readAt + SEAT_STATE_MS) states.set(key, { until: readAt + SEAT_STATE_MS, answer: Promise.resolve({ version, states: lettersOf(seats) }) });
  return { version, seats, layout };
}

const LETTERS: Record<SeatState, string> = { available: "a", taken: "t", blocked: "b" };
const lettersOf = (seats: Array<{ state: SeatState }>) => seats.map((seat) => LETTERS[seat.state]).join("");

/** What a group of friends sees is for that group only, so it has an answer of its own. */
const stateKey = (eventId: string, groupId: string | null) => (groupId ? `${eventId}:${groupId}` : eventId);

/** How long one answer serves everyone who is choosing seats for the event. */
export const SEAT_STATE_MS = 2000;
const states = new Map<string, { until: number; answer: Promise<{ version: string; states: string } | null> }>();

/** The same answer for someone with the link of a group of friends; never shared with other buyers. */
export async function groupSeatState(eventId: string, groupToken: string) {
  const groupId = await openGroupId(prisma, eventId, groupToken, new Date());
  return groupId ? sharedState(stateKey(eventId, groupId), () => publicSeatMap(eventId, groupToken)) : publicSeatState(eventId);
}

/** One letter per seat, in the order of the full map: free, taken or off sale. */
export function publicSeatState(eventId: string, now = Date.now()) {
  return sharedState(eventId, () => publicSeatMap(eventId), now);
}

/** Reads the hall at most once in SEAT_STATE_MS for each key, however many people ask. */
function sharedState(key: string, read: () => ReturnType<typeof publicSeatMap>, now = Date.now()) {
  const known = states.get(key);
  if (known && known.until > now) return known.answer;
  for (const [id, { until }] of states) if (until <= now) states.delete(id);
  const answer = read().then((map) => map && { version: map.version, states: lettersOf(map.seats) });
  states.set(key, { until: now + SEAT_STATE_MS, answer });
  // A failed read is not kept for the next visitor.
  answer.catch(() => { if (states.get(key)?.answer === answer) states.delete(key); });
  return answer;
}
