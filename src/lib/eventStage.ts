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
}): EventStage {
  if (input.ended || input.phase === "ended") return "ended";
  if (input.phase === "live") return "live";
  if (!input.ticketing || !input.tickets || input.tickets.length === 0) return "info";
  const onSale = input.tickets.filter((ticket) => !ticket.soldOut && ticket.buyable);
  if (onSale.length === 0) return input.tickets.every((ticket) => ticket.soldOut) ? "soldout" : "info";
  return onSale.some((ticket) => ticket.lowStock) ? "few" : "onsale";
}

/** The words on the hero's status chip, or null when the stage needs none. */
export function stageChipLabel(stage: EventStage): string | null {
  switch (stage) {
    case "ended": return "Ended";
    case "live": return "Happening now";
    case "few": return "Filling fast";
    case "onsale": return "On sale";
    case "soldout": return "Sold out";
    default: return null;
  }
}
