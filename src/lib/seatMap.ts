/** One seat as the public seat map returns it. */
export interface MapSeat {
  id: string;
  ticketTypeId: string;
  section: string;
  row: string;
  number: string;
  position: number;
  accessible: boolean;
  state: "available" | "taken" | "blocked";
}

export interface SeatRowGroup { row: string; seats: MapSeat[] }
export interface SeatSectionGroup { section: string; rows: SeatRowGroup[] }

/** Seats grouped by section and row, in the order the server sends them (section, row, position). */
export function groupSeats(seats: MapSeat[]): SeatSectionGroup[] {
  const sections: SeatSectionGroup[] = [];
  for (const seat of seats) {
    let section = sections.find((candidate) => candidate.section === seat.section);
    if (!section) { section = { section: seat.section, rows: [] }; sections.push(section); }
    let row = section.rows.find((candidate) => candidate.row === seat.row);
    if (!row) { row = { row: seat.row, seats: [] }; section.rows.push(row); }
    row.seats.push(seat);
  }
  for (const section of sections) for (const row of section.rows) row.seats.sort((a, b) => a.position - b.position);
  return sections;
}

/** Adds or removes one seat from the visitor's choice; a full choice ignores a further seat. */
export function toggleSeat(selected: string[], seatId: string, max: number): string[] {
  if (selected.includes(seatId)) return selected.filter((id) => id !== seatId);
  if (selected.length >= max) return selected;
  return [...selected, seatId];
}

/** What a screen reader hears for one seat. */
export function seatAriaLabel(seat: MapSeat, selected: boolean): string {
  const status = selected ? "selected" : seat.state === "available" ? "available" : seat.state === "blocked" ? "not on sale" : "taken";
  return `${seat.section}, row ${seat.row}, seat ${seat.number}${seat.accessible ? ", accessible" : ""}, ${status}`;
}

/** "Row A seats 1, 2 and 3" style summary of chosen seats, in map order. */
export function describeChoice(seats: MapSeat[], selected: string[]): string {
  const chosen = seats.filter((seat) => selected.includes(seat.id));
  return chosen.map((seat) => `${seat.section} ${seat.row}${seat.number}`).join(", ");
}

/** "A:10, B:10, C:12" into rows of seats. Row names are up to 8 characters; each row holds 1 to 200 seats. */
export function parseRowSpecs(text: string): { rows: Array<{ row: string; count: number }>; error: string | null } {
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return { rows: [], error: "Add at least one row, for example A:10" };
  const rows: Array<{ row: string; count: number }> = [];
  for (const part of parts) {
    const match = /^([^:\s]{1,8})\s*:\s*(\d{1,3})$/.exec(part);
    if (!match) return { rows: [], error: `"${part}" is not a row. Write it like A:10 (row name, colon, number of seats).` };
    const count = Number(match[2]);
    if (count < 1 || count > 200) return { rows: [], error: `Row ${match[1]} needs between 1 and 200 seats.` };
    if (rows.some((existing) => existing.row.toLowerCase() === match[1].toLowerCase())) return { rows: [], error: `Row ${match[1]} is listed twice.` };
    rows.push({ row: match[1], count });
  }
  return { rows, error: null };
}
