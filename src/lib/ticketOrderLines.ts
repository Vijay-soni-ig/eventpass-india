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

/** Counts issued tickets by their type name, in the order each type first appears. */
export function linesFromTickets(tickets: Array<{ ticketTypeName: string }>): TicketOrderLine[] {
  const counts = new Map<string, number>();
  for (const ticket of tickets) counts.set(ticket.ticketTypeName, (counts.get(ticket.ticketTypeName) ?? 0) + 1);
  return [...counts].map(([name, quantity]) => ({ name, quantity }));
}

/** How many of each ticket type the visitor has chosen, by ticket type id. */
export type Basket = Record<string, number>;

interface BasketTicketType {
  id: string;
  soldOut: boolean;
  remaining: number;
  maxPerOrder: number;
}

/** The most of one type a single order can hold right now. */
export function maxPerOrderNow(ticket: BasketTicketType): number {
  return Math.max(0, Math.min(ticket.maxPerOrder, ticket.remaining));
}

/** Drops types that are gone or sold out, and lowers counts to what can still be bought. */
export function clampBasket(basket: Basket, types: BasketTicketType[]): Basket {
  const next: Basket = {};
  for (const [id, quantity] of Object.entries(basket)) {
    const ticket = types.find((type) => type.id === id);
    if (!ticket || ticket.soldOut || quantity <= 0) continue;
    const allowed = Math.min(quantity, maxPerOrderNow(ticket));
    if (allowed > 0) next[id] = allowed;
  }
  return next;
}

/** "id:2,id:1" — a basket in a link, so it survives signing in. */
export function basketToParam(basket: Basket): string {
  return Object.entries(basket)
    .filter(([, quantity]) => quantity > 0)
    .map(([id, quantity]) => `${id}:${quantity}`)
    .join(",");
}

export function basketFromParam(value: string | null): Basket {
  const basket: Basket = {};
  for (const part of (value ?? "").split(",")) {
    const [id, count] = part.split(":");
    const quantity = Number(count);
    if (id && Number.isSafeInteger(quantity) && quantity > 0) basket[id.trim()] = quantity;
  }
  return basket;
}

/**
 * What the checkout starts with: the basket from the link, else the one ticket
 * type the link names, else the only type on sale. With several types and no
 * link, nothing is chosen for the visitor.
 */
export function initialBasket(types: BasketTicketType[], requested: { basket: Basket; ticketId: string; quantity: number }): Basket {
  if (Object.keys(requested.basket).length > 0) return clampBasket(requested.basket, types);
  if (requested.ticketId) {
    const ticket = types.find((type) => type.id === requested.ticketId);
    if (!ticket || ticket.soldOut) return {};
    return { [ticket.id]: Math.max(1, Math.min(requested.quantity, maxPerOrderNow(ticket))) };
  }
  const onSale = types.filter((type) => !type.soldOut);
  return onSale.length === 1 ? { [onSale[0].id]: 1 } : {};
}
