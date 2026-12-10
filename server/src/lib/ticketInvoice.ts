import { balanceLines, invoicePayment, type InvoiceLine, type InvoiceParty, type PaymentInvoiceSource } from "./exhibitorInvoice";

/**
 * Invoice for a paid event ticket order, built only from what was stored when
 * the order was priced and paid (each ticket type's price on the order and the
 * payment breakdown), so it always agrees with what the buyer was charged. The
 * reference is derived from the payment id, like the stall invoice.
 */
export interface TicketInvoice extends ReturnType<typeof invoicePayment> {
  seller: InvoiceParty;
  buyer: InvoiceParty;
  event: { name: string; venue: string | null; city: string | null; startDate: string | null; endDate: string | null };
  lines: InvoiceLine[];
}

export interface TicketInvoiceSource extends PaymentInvoiceSource {
  lines: Array<{ ticketTypeName: string; quantity: number; unitPrice: number | string | { toString(): string } }>;
  event: { name: string; venue: string | null; city: string | null; startDate: Date | null; endDate: Date | null };
  seller: InvoiceParty;
  buyer: InvoiceParty;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function buildTicketInvoice(source: TicketInvoiceSource): TicketInvoice {
  const payment = invoicePayment(source);
  const lines = balanceLines(
    source.lines.map((line) => {
      const unitPrice = round2(Number(line.unitPrice));
      // "Delegate" reads "Delegate ticket"; "General Ticket" or "VIP Pass" already say what they are.
      const description = /\b(ticket|pass|entry|admission)\b/i.test(line.ticketTypeName) ? line.ticketTypeName : `${line.ticketTypeName} ticket`;
      return { description, quantity: line.quantity, unitPrice, amount: round2(unitPrice * line.quantity) };
    }),
    payment.subtotal,
  );
  return {
    ...payment,
    seller: source.seller,
    buyer: source.buyer,
    event: {
      name: source.event.name,
      venue: source.event.venue,
      city: source.event.city,
      startDate: source.event.startDate?.toISOString() ?? null,
      endDate: source.event.endDate?.toISOString() ?? null,
    },
    lines,
  };
}
