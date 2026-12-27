import { prisma } from "./prisma";
import { seatLabel, seatLayoutForEvent, type SeatLayoutView } from "./eventSeats";

export interface HallSeat {
  id: string; ticketTypeId: string; section: string; row: string; number: string; position: number;
  x: number | null; y: number | null; accessible: boolean; companionOf: string | null; limitedView: boolean;
}

export interface TicketSeat {
  seatId: string;
  label: string;
  /** How to walk to the seat, in short sentences; empty for a seat without a place on the map. */
  directions: string[];
  /** The other seats this person holds a ticket for in the same order. */
  alsoMine: string[];
  /** Every seat of the hall. It says nothing about who sits where or what is sold. */
  seats: HallSeat[];
  layout: SeatLayoutView;
}

export function ordinal(n: number) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

type Stage = Pick<SeatLayoutView, "stageLabel" | "stageX" | "stageY" | "stageWidth" | "stageHeight">;

/**
 * Which row counted from the stage, and which seat counted from the nearer end of the row, for someone who faces the stage.
 * Worked out from where the seats are, so it also holds for a balcony at the side of the hall.
 */
export function seatDirections(seats: HallSeat[], seatId: string, stage: Stage): string[] {
  const seat = seats.find((candidate) => candidate.id === seatId);
  const section = seats.filter((candidate) => candidate.section === seat?.section);
  if (!seat || section.some((candidate) => candidate.x === null || candidate.y === null)) return [];
  const at = { x: stage.stageX + stage.stageWidth / 2, y: stage.stageY + stage.stageHeight / 2 };
  const what = stage.stageLabel.toLowerCase() === "screen" ? "screen" : "stage";

  const rows = new Map<string, HallSeat[]>();
  for (const one of section) rows.set(one.row, [...(rows.get(one.row) ?? []), one]);
  const distance = (row: HallSeat[]) => row.reduce((sum, one) => sum + Math.hypot(one.x! - at.x, one.y! - at.y), 0) / row.length;
  const order = [...rows].map(([name, row]) => ({ name, far: distance(row) })).sort((a, b) => a.far - b.far).map((row) => row.name);
  const place = order.indexOf(seat.row);
  const steps: string[] = [];
  if (order.length > 1) {
    steps.push(place === 0 ? `Row ${seat.row} is the front row of ${seat.section}.`
      : place === order.length - 1 ? `Row ${seat.row} is the last of the ${order.length} rows of ${seat.section}.`
        : `Row ${seat.row} is the ${ordinal(place + 1)} row of ${seat.section}, counted from the ${what}.`);
  }

  const row = rows.get(seat.row)!;
  if (row.length > 1) {
    // The way the whole row looks at the stage; "left" is the left hand of someone sitting in it.
    const middle = { x: row.reduce((sum, one) => sum + one.x!, 0) / row.length, y: row.reduce((sum, one) => sum + one.y!, 0) / row.length };
    const ahead = { x: at.x - middle.x, y: at.y - middle.y };
    const right = (one: HallSeat) => (one.x! - middle.x) * -ahead.y + (one.y! - middle.y) * ahead.x;
    const forward = (one: HallSeat) => (one.x! - middle.x) * ahead.x + (one.y! - middle.y) * ahead.y;
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
    // A row that runs towards the stage, or wraps around it, has no left and right end to count from.
    if (spread(row.map(right)) < 1.3 * spread(row.map(forward))) return steps;
    const line = [...row].sort((a, b) => right(a) - right(b));
    const fromLeft = line.indexOf(seat);
    const fromRight = line.length - 1 - fromLeft;
    const [side, count] = fromLeft <= fromRight ? ["left", fromLeft] : ["right", fromRight];
    steps.push(count === 0 ? `Seat ${seat.number} is at the ${side} end of the row when you face the ${what}.`
      : `Seat ${seat.number} is the ${ordinal(count + 1)} seat from the ${side} when you face the ${what}.`);
  }
  return steps;
}

/**
 * Where the seat of a ticket is in the hall, or null when the ticket has no seat or no longer counts. With `userId` the
 * ticket must belong to that person.
 */
export async function ticketSeat(ticketId: string, userId?: string): Promise<TicketSeat | null> {
  const ticket = await prisma.eventTicket.findFirst({
    where: { id: ticketId, status: { in: ["ACTIVE", "USED"] }, ...(userId ? { userId } : {}) },
    select: { eventId: true, userId: true, eventTicketOrderId: true },
  });
  if (!ticket) return null;
  const mine = await prisma.eventSeat.findMany({
    where: { eventId: ticket.eventId, ticket: { eventTicketOrderId: ticket.eventTicketOrderId, userId: ticket.userId, status: { in: ["ACTIVE", "USED"] } } },
    select: { id: true, ticketId: true },
  });
  const seatId = mine.find((seat) => seat.ticketId === ticketId)?.id;
  if (!seatId) return null;
  const [rows, layout] = await Promise.all([
    prisma.eventSeat.findMany({
      where: { eventId: ticket.eventId },
      orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }, { id: "asc" }],
      select: { id: true, eventTicketTypeId: true, section: true, row: true, number: true, position: true, x: true, y: true, accessible: true, companionOfSeatId: true, limitedView: true },
    }),
    seatLayoutForEvent(prisma, ticket.eventId),
  ]);
  const seats = rows.map(({ eventTicketTypeId, companionOfSeatId, ...seat }): HallSeat => ({ ...seat, ticketTypeId: eventTicketTypeId, companionOf: companionOfSeatId }));
  return {
    seatId,
    label: seatLabel(seats.find((seat) => seat.id === seatId)!),
    directions: seatDirections(seats, seatId, layout),
    alsoMine: mine.filter((seat) => seat.id !== seatId).map((seat) => seat.id),
    seats,
    layout,
  };
}
