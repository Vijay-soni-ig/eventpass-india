/** The add/edit row of an exhibition's ticket types, as typed. */
export interface TicketFormValues {
  name: string;
  price: string;
  quantity: string;
  tax: string;
}

export interface TicketPayload {
  name: string;
  price: number;
  quantity: number;
  taxPercent: number;
}

export const EMPTY_TICKET_FORM: TicketFormValues = { name: "", price: "", quantity: "", tax: "0" };

/**
 * Checks the form and returns what to send, or the first problem in words. `sold` is how many are already sold: the
 * quantity can't go below it (the server refuses that too). A quantity of 0 would put the ticket off sale, so at
 * least 1 is required; hiding is the way to stop selling.
 */
export function readTicketForm(values: TicketFormValues, sold = 0): { payload: TicketPayload } | { error: string } {
  const name = values.name.trim();
  if (!name) return { error: "Enter a ticket name" };
  if (values.price.trim() === "") return { error: "Enter a price (0 for a free ticket)" };
  const price = Number(values.price);
  if (!Number.isFinite(price) || price < 0) return { error: "Price can't be negative" };
  const quantity = Number(values.quantity);
  if (values.quantity.trim() === "" || !Number.isInteger(quantity) || quantity < 1) return { error: "Enter how many tickets are for sale (1 or more)" };
  if (quantity < sold) return { error: `${sold} ${sold === 1 ? "ticket is" : "tickets are"} already sold, so the quantity can't go below ${sold}` };
  const taxPercent = values.tax.trim() === "" ? 0 : Number(values.tax);
  if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) return { error: "Tax must be between 0 and 100%" };
  return { payload: { name, price: Math.round(price * 100) / 100, quantity, taxPercent } };
}
