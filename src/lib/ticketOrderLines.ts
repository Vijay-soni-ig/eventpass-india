/** One ticket type in an order, with how many of it were bought. */
export interface TicketOrderLine {
  name: string;
  quantity: number;
}

/** "Adult × 2, Student × 1" — every ticket type in an order, in the order given. */
export function ticketOrderLinesLabel(lines: TicketOrderLine[]): string {
  return lines
    .filter((line) => line.quantity > 0)
    .map((line) => `${line.name} × ${line.quantity}`)
    .join(", ");
}
