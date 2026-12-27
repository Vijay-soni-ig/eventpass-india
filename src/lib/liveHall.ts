import type { MapSeat } from "@/lib/seatMap";

/** One letter for each seat: x off sale, e not sold, s sold and not here yet, i inside. */
export type HallLetter = "x" | "e" | "s" | "i";
export interface HallTypeCount { id: string; tickets: number; arrived: number; unseated: number; unseatedArrived: number }
export interface LiveHallState { at: string; version: string; today: boolean; states: string; types: HallTypeCount[] }
export type HallSeat = Omit<MapSeat, "state">;
export interface HallCount { name: string; tickets: number; arrived: number }

/** What a screen reader hears after a seat's name, and the legend says. */
export const HALL_WORDS: Record<HallLetter, string> = { i: "arrived", s: "not here yet", e: "not sold", x: "off sale" };

export function lettersBySeat(seats: Array<{ id: string }>, states: string): Map<string, HallLetter> {
  return new Map(seats.map((seat, index) => [seat.id, (states[index] ?? "e") as HallLetter]));
}

export function hallTotal(types: HallTypeCount[]): { tickets: number; arrived: number; waiting: number; percent: number } {
  const tickets = types.reduce((sum, type) => sum + type.tickets, 0);
  const arrived = types.reduce((sum, type) => sum + type.arrived, 0);
  // Never "100%" while someone is still missing, nor "0%" once someone is in.
  const share = tickets === 0 ? 0 : (arrived / tickets) * 100;
  return { tickets, arrived, waiting: tickets - arrived, percent: share > 99 && share < 100 ? 99 : share > 0 && share < 1 ? 1 : Math.round(share) };
}

/** Sold and arrived in each section, in the order of the hall, then the tickets that have no seat. */
export function hallSections(seats: HallSeat[], letters: Map<string, HallLetter>, types: HallTypeCount[], typeName: (id: string) => string): HallCount[] {
  const sections = new Map<string, HallCount>();
  for (const seat of seats) {
    const letter = letters.get(seat.id);
    const count = sections.get(seat.section) ?? { name: seat.section, tickets: 0, arrived: 0 };
    if (letter === "s" || letter === "i") count.tickets += 1;
    if (letter === "i") count.arrived += 1;
    sections.set(seat.section, count);
  }
  const unseated = types.filter((type) => type.unseated > 0).map((type) => ({ name: `${typeName(type.id)}, no seat`, tickets: type.unseated, arrived: type.unseatedArrived }));
  return [...sections.values(), ...unseated];
}

/** The state after one person was let in, before the next answer of the server. */
export function withArrival(state: LiveHallState, seats: HallSeat[], seatId: string): LiveHallState {
  const index = seats.findIndex((seat) => seat.id === seatId);
  if (index < 0 || state.states[index] !== "s") return state;
  return {
    ...state,
    states: `${state.states.slice(0, index)}i${state.states.slice(index + 1)}`,
    types: state.types.map((type) => (type.id === seats[index].ticketTypeId ? { ...type, arrived: type.arrived + 1 } : type)),
  };
}
