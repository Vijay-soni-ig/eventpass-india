import type { BandChoice, HallBand } from "@/hooks/useSavedHalls";

/** What the organizer has filled in for one part of the hall: a ticket's id, a new ticket, or nothing. */
export interface BandDraft { as: string; name: string; price: string }
export const NEW_TICKET = "new";
export const LEAVE_OUT = "none";

type Ticket = { id: string; name: string; sold: number; reserved: number };
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The likely answer for each part: the event's ticket with the same name, or a new one with the name and price it had. */
export function firstDrafts(bands: HallBand[], tickets: Ticket[]): BandDraft[] {
  return bands.map((band) => {
    const match = tickets.find((ticket) => same(ticket.name, band.name) && ticket.sold === 0 && ticket.reserved === 0);
    // A ticket that already sold without seats can't get any, so the new one needs another name.
    const clash = !match && tickets.some((ticket) => same(ticket.name, band.name));
    return { as: match?.id ?? NEW_TICKET, name: clash ? `${band.name} seats` : band.name, price: String(band.price) };
  });
}

/** The drafts as the server takes them, or what is still wrong: for one part, or for all of them (band -1). */
export function readDrafts(bands: HallBand[], drafts: BandDraft[], tickets: Ticket[]): { choices: BandChoice[]; error: { band: number; field: "name" | "price" | null; message: string } | null } {
  const choices: BandChoice[] = [];
  const names = tickets.map((ticket) => ticket.name);
  const wrong = (band: number, field: "name" | "price" | null, message: string) => ({ choices: [], error: { band, field, message } });
  for (const [band, draft] of drafts.entries()) {
    if (draft.as === LEAVE_OUT) continue;
    if (draft.as !== NEW_TICKET) { choices.push({ band, ticketTypeId: draft.as }); continue; }
    const name = draft.name.trim();
    if (!name) return wrong(band, "name", `Name the ticket for ${bands[band].name}.`);
    if (names.some((known) => same(known, name))) return wrong(band, "name", `There is already a ticket called ${name}. Choose it from the list, or use another name.`);
    names.push(name);
    const price = draft.price.trim() === "" ? NaN : Number(draft.price);
    if (!Number.isFinite(price) || price < 0 || Math.abs(price * 100 - Math.round(price * 100)) > 1e-6) return wrong(band, "price", `Give ${name} a price in rupees, for example 499. 0 makes it free.`);
    choices.push({ band, newTicket: { name, price } });
  }
  if (choices.length === 0) return wrong(-1, null, "Choose a ticket for at least one part of the hall.");
  return { choices, error: null };
}
