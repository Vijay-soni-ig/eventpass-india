import type { MapSeat } from "@/lib/seatMap";
import { shortSeat } from "@/lib/seatMap";

/** Selling at the counter: what the page works out before the server is asked. */

export type SaleKind = "SALE" | "GUEST";
export type PayMethod = "CASH" | "UPI" | "CARD" | "BANK" | "OTHER";
export type GuestReason = "GUEST" | "SPONSOR" | "VIP" | "PERFORMER" | "PRESS" | "STAFF" | "FREE_ENTRY" | "OTHER";

export const PAY_METHODS: Array<{ value: PayMethod; label: string }> = [
  { value: "CASH", label: "Cash" }, { value: "UPI", label: "UPI" }, { value: "CARD", label: "Card" }, { value: "BANK", label: "Bank transfer" }, { value: "OTHER", label: "Other" },
];
export const GUEST_REASONS: Array<{ value: GuestReason; label: string }> = [
  { value: "GUEST", label: "Guest" }, { value: "SPONSOR", label: "Sponsor" }, { value: "VIP", label: "VIP" }, { value: "PERFORMER", label: "Performer or speaker" },
  { value: "PRESS", label: "Press" }, { value: "STAFF", label: "Staff" }, { value: "FREE_ENTRY", label: "Free entry" }, { value: "OTHER", label: "Other" },
];
export const payMethodLabel = (value: string | null) => PAY_METHODS.find((method) => method.value === value)?.label ?? "Other";
export const guestReasonLabel = (value: string | null) => GUEST_REASONS.find((reason) => reason.value === value)?.label ?? "Guest";

/** The most tickets one sale can hold; the server has the same limit. */
export const MAX_COUNTER_TICKETS = 100;

export interface CounterTicketType { id: string; name: string; price: number; currency: string; seated: boolean; remaining: number; /** Good for every day, so no day is chosen. */ allDays?: boolean }

/** One tap at the counter: any seat that isn't sold can be chosen, also one kept off sale. */
export function tapCounterSeat(seats: MapSeat[], selected: string[], seatId: string): { selected: string[]; notice: string } {
  if (selected.includes(seatId)) return { selected: selected.filter((id) => id !== seatId), notice: "" };
  const seat = seats.find((candidate) => candidate.id === seatId);
  if (!seat || seat.state === "taken") return { selected, notice: seat ? `${shortSeat(seat)} is already sold.` : "" };
  if (selected.length >= MAX_COUNTER_TICKETS) return { selected, notice: `One sale can hold at most ${MAX_COUNTER_TICKETS} tickets.` };
  return { selected: [...selected, seatId], notice: "" };
}

/** The chosen seats somebody else got in the meantime. */
export function lostSeats(seats: MapSeat[], selected: string[]): MapSeat[] {
  if (selected.length === 0) return [];
  const chosen = new Set(selected);
  return seats.filter((seat) => seat.state === "taken" && chosen.has(seat.id));
}

const plain = (text: string) => text.toLowerCase().replace(/\b(row|seat)\b/g, "").replace(/[^\p{L}\p{N}]/gu, "");

/** The seats that "B12", "b 12" or "Balcony B12" can mean. */
export function seatsNamed(seats: MapSeat[], text: string): MapSeat[] {
  const wanted = plain(text);
  if (!wanted) return [];
  const full = seats.filter((seat) => plain(`${seat.section}${seat.row}${seat.number}`) === wanted);
  return full.length > 0 ? full : seats.filter((seat) => plain(`${seat.row}${seat.number}`) === wanted);
}

/** "500", "₹1,200.50" as a number of rupees, or null when it isn't a price. */
export function parsePrice(text: string): number | null {
  const value = text.replace(/[₹,\s]/g, "");
  return /^\d{1,7}(\.\d{1,2})?$/.test(value) ? Number(value) : null;
}

export interface SaleLine { eventTicketTypeId: string; quantity: number; seatIds: string[]; unitPrice?: number }

/** The lines of an order: seats by their ticket type, then the tickets without a seat. */
export function saleLines(types: CounterTicketType[], seats: MapSeat[], selected: string[], quantities: Record<string, number>): SaleLine[] {
  const chosen = new Set(selected);
  return types.flatMap((type) => {
    const seatIds = type.seated ? seats.filter((seat) => seat.ticketTypeId === type.id && chosen.has(seat.id)).map((seat) => seat.id) : [];
    const quantity = type.seated ? seatIds.length : (quantities[type.id] ?? 0);
    return quantity > 0 ? [{ eventTicketTypeId: type.id, quantity, seatIds }] : [];
  });
}

/** Today's date (YYYY-MM-DD) where the event is. */
export function todayAt(timezone: string, now = new Date()): string {
  const day = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  try { return day(timezone); } catch { return day("Asia/Kolkata"); }
}

/** The days from start to end that are not over yet. */
export function visitDays(start: string | null, end: string | null, today: string): string[] {
  if (!start) return [];
  const last = end ?? start;
  const days: string[] = [];
  for (let day = start > today ? start : today; day <= last && days.length < 366; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) days.push(day);
  return days;
}

export interface BookTotal { sellerId: string | null; seller: string | null; kind: SaleKind; method: PayMethod | null; currency: string; tickets: number; taken: number; returned: number }
export interface MoneyRow { key: string; label: string; currency: string; tickets: number; inHand: number; returned: number }

function sumBy(rows: BookTotal[], key: (row: BookTotal) => string, label: (row: BookTotal) => string): MoneyRow[] {
  const sums = new Map<string, MoneyRow>();
  for (const row of rows) {
    const id = `${key(row)}|${row.currency}`;
    const sum = sums.get(id) ?? { key: id, label: label(row), currency: row.currency, tickets: 0, inHand: 0, returned: 0 };
    sum.tickets += row.tickets;
    sum.inHand = Math.round((sum.inHand + row.taken - row.returned) * 100) / 100;
    sum.returned = Math.round((sum.returned + row.returned) * 100) / 100;
    sums.set(id, sum);
  }
  return [...sums.values()].sort((a, b) => b.inHand - a.inHand || a.label.localeCompare(b.label));
}

/** What should be in the cash box, on the UPI account and so on: taken less given back. */
export const moneyByMethod = (totals: BookTotal[]) => sumBy(totals.filter((row) => row.kind === "SALE"), (row) => row.method ?? "OTHER", (row) => payMethodLabel(row.method));
export const moneyBySeller = (totals: BookTotal[]) => sumBy(totals, (row) => row.sellerId ?? "", (row) => row.seller ?? "Someone no longer here");
export const guestTickets = (totals: BookTotal[]) => totals.reduce((sum, row) => sum + (row.kind === "GUEST" ? row.tickets : 0), 0);
