// Where a public event stands for a visitor right now: it drives the status chip and the
// action card in the event page hero.
//
// The server decides "ended" (the event page payload) and "filling fast" (each ticket type's
// lowStock flag, from the organizer's own rule), so the page never invents either.

import type { EventPhase } from "@/lib/eventCountdown";

export type EventStage =
  /** Over: nothing can be bought. */
  | "ended"
  /** Running today. */
  | "live"
  /** Tickets on sale, and at least one is filling fast. */
  | "few"
  /** Tickets on sale. */
  | "onsale"
  /** Tickets were listed, and every one is sold out. */
  | "soldout"
  /** Nothing on sale yet, and a sale start is set. */
  | "soon"
  /** No ticket sale on this page (registration only, or tickets not on sale yet). */
  | "info";

export interface StageTicket {
  soldOut: boolean;
  lowStock?: boolean;
  /** False while this ticket is listed but cannot be bought yet (paid tickets before payouts are set up). */
  buyable: boolean;
}

export function eventStage(input: {
  ended: boolean;
  phase: EventPhase["kind"];
  ticketing: boolean;
  /** undefined while the ticket list is loading or failed. */
  tickets: StageTicket[] | undefined;
  /** When the next ticket type goes on sale (from the ticket list), if one is still ahead. */
  nextSaleStartsAt?: string | null;
}): EventStage {
  if (input.ended || input.phase === "ended") return "ended";
  if (input.phase === "live") return "live";
  if (!input.ticketing || !input.tickets) return "info";
  const onSale = input.tickets.filter((ticket) => !ticket.soldOut && ticket.buyable);
  // Listed tickets held back only until the organizer can be paid are not "coming soon".
  const heldBack = input.tickets.some((ticket) => !ticket.soldOut && !ticket.buyable);
  if (onSale.length === 0 && input.nextSaleStartsAt && !heldBack) return "soon";
  if (input.tickets.length === 0) return "info";
  if (onSale.length === 0) return input.tickets.every((ticket) => ticket.soldOut) ? "soldout" : "info";
  return onSale.some((ticket) => ticket.lowStock) ? "few" : "onsale";
}

/** "1 Feb, 10:00 AM" in the event's own timezone. */
export function saleOpensLabel(iso: string, timeZone?: string | null): string {
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true };
  try {
    return new Date(iso).toLocaleString("en-IN", { ...options, timeZone: timeZone || "Asia/Kolkata" });
  } catch {
    return new Date(iso).toLocaleString("en-IN", { ...options, timeZone: "Asia/Kolkata" });
  }
}

/** The words on the hero's status chip, or null when the stage needs none. */
export function stageChipLabel(stage: EventStage, salesOpen?: string): string | null {
  switch (stage) {
    case "soon": return salesOpen ? `Sales open ${salesOpen}` : "Coming soon";
    case "ended": return "Ended";
    case "live": return "Happening now";
    case "few": return "Filling fast";
    case "onsale": return "On sale";
    case "soldout": return "Sold out";
    default: return null;
  }
}
