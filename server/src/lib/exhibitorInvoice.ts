/**
 * Invoice for a paid stall booking, built only from what the server already stored when the
 * booking was priced and paid (stall price, add-on snapshots, payment breakdown). Nothing is
 * recalculated, so the invoice always agrees with what the exhibitor was charged.
 *
 * The invoice reference is derived from the payment id: stable and unique, but NOT a statutory
 * sequential series. Platforms that must issue GST tax invoices in an unbroken numbered series
 * need a dedicated sequence; see the launch notes.
 */
type Money = number | string | { toString(): string } | null | undefined;
const num = (value: Money): number => Number(value ?? 0);
const round2 = (value: number): number => Math.round(value * 100) / 100;

export interface InvoiceParty {
  name: string;
  address: string | null;
  gstin: string | null;
  pan: string | null;
}

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface StallInvoice {
  invoiceNumber: string;
  issuedAt: string;
  status: "paid" | "partially_refunded" | "refunded";
  currency: string;
  seller: InvoiceParty;
  buyer: InvoiceParty;
  exhibition: { name: string; venue: string | null; city: string | null; startDate: string | null; endDate: string | null };
  stall: { code: string | null; type: string | null; size: string | null };
  lines: InvoiceLine[];
  subtotal: number;
  platformFee: { amount: number; paidBy: string } | null;
  tax: { percent: number | null; amount: number } | null;
  /** Payment processing fee the exhibitor paid on top; null when the organizer absorbed it. */
  processingFee: number | null;
  discount: number;
  total: number;
  refunded: number;
  /** Set when the stall is paid in parts: the whole price and where it stands, before any payment fee. */
  plan: { part: number; parts: number; stallTotal: number; paid: number; left: number } | null;
}

export interface InvoiceSource {
  paymentId: string;
  paymentStatus: string;
  currency: string;
  paidAt: Date;
  baseAmount: Money;
  platformFeeAmount: Money;
  feePaidBy: string;
  gatewayFeeAmount?: Money;
  processingFeePaidBy?: string;
  taxAmount: Money;
  taxPercent: Money;
  discountAmount: Money;
  amount: Money;
  refundedAmount: Money;
  stall: { code: string | null; stallType: string | null; size: string | null; price: Money };
  addOns: Array<{ name: string; quantity: number; unitPrice: Money; lineTotal: Money }>;
  plan?: { part: number; total: Money; parts: Array<{ number: number; amount: Money; paid: boolean }> } | null;
  exhibition: { name: string; venue: string | null; city: string | null; startDate: Date | null; endDate: Date | null };
  seller: InvoiceParty;
  buyer: InvoiceParty;
}

/** The payment part every invoice shares: where the money came from, all taken from the stored payment. */
export type PaymentInvoiceSource = Pick<InvoiceSource,
  "paymentId" | "paymentStatus" | "currency" | "paidAt" | "baseAmount" | "platformFeeAmount" | "feePaidBy" |
  "gatewayFeeAmount" | "processingFeePaidBy" | "taxAmount" | "taxPercent" | "discountAmount" | "amount" | "refundedAmount">;

export function invoicePayment(source: PaymentInvoiceSource) {
  const fee = round2(num(source.platformFeeAmount));
  const processingFee = source.processingFeePaidBy === "buyer" ? round2(num(source.gatewayFeeAmount)) : 0;
  const tax = round2(num(source.taxAmount));
  const status: StallInvoice["status"] = source.paymentStatus === "refunded" ? "refunded" : source.paymentStatus === "partially_refunded" ? "partially_refunded" : "paid";
  return {
    invoiceNumber: `INV-${source.paidAt.getUTCFullYear()}-${source.paymentId.replace(/-/g, "").slice(0, 8).toUpperCase()}`,
    issuedAt: source.paidAt.toISOString(),
    status,
    currency: source.currency,
    subtotal: round2(num(source.baseAmount)),
    platformFee: fee > 0 ? { amount: fee, paidBy: source.feePaidBy } : null,
    tax: tax > 0 ? { percent: source.taxPercent === null || source.taxPercent === undefined ? null : num(source.taxPercent), amount: tax } : null,
    processingFee: processingFee > 0 ? processingFee : null,
    discount: round2(num(source.discountAmount)),
    total: round2(num(source.amount)),
    refunded: round2(num(source.refundedAmount)),
  };
}

/** Lines that always add up to the subtotal charged: any difference gets its own line. */
export function balanceLines(lines: InvoiceLine[], subtotal: number): InvoiceLine[] {
  const itemised = round2(lines.reduce((sum, line) => sum + line.amount, 0));
  if (itemised === subtotal) return lines;
  return [...lines, { description: "Price adjustment", quantity: 1, unitPrice: round2(subtotal - itemised), amount: round2(subtotal - itemised) }];
}

export function buildStallInvoice(source: InvoiceSource): StallInvoice {
  const payment = invoicePayment(source);
  // Prices can change between booking and payment (e.g. a pricing rule). Never show lines that
  // disagree with the subtotal actually charged: put any difference on its own line.
  const { plan } = source;
  const partName = plan ? (plan.part === 0 ? "deposit" : `payment ${plan.part + 1} of ${plan.parts.length}`) : null;
  const stallName = ["Exhibition stall", source.stall.code, [source.stall.stallType, source.stall.size].filter(Boolean).join(" ")].filter(Boolean).join(" — ");
  const lines = partName ? [{
    description: `${stallName}${source.addOns.length ? ` with ${source.addOns.map((item) => (item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name)).join(", ")}` : ""}: ${partName}`,
    quantity: 1, unitPrice: payment.subtotal, amount: payment.subtotal,
  }] : balanceLines([
    {
      description: stallName,
      quantity: 1,
      unitPrice: round2(num(source.stall.price)),
      amount: round2(num(source.stall.price)),
    },
    ...source.addOns.map((item) => ({ description: item.name, quantity: item.quantity, unitPrice: round2(num(item.unitPrice)), amount: round2(num(item.lineTotal)) })),
  ], payment.subtotal);
  return {
    invoiceNumber: payment.invoiceNumber,
    issuedAt: payment.issuedAt,
    status: payment.status,
    currency: payment.currency,
    seller: source.seller,
    buyer: source.buyer,
    exhibition: {
      name: source.exhibition.name,
      venue: source.exhibition.venue,
      city: source.exhibition.city,
      startDate: source.exhibition.startDate?.toISOString() ?? null,
      endDate: source.exhibition.endDate?.toISOString() ?? null,
    },
    stall: { code: source.stall.code, type: source.stall.stallType, size: source.stall.size },
    lines,
    subtotal: payment.subtotal,
    platformFee: payment.platformFee,
    tax: payment.tax,
    processingFee: payment.processingFee,
    discount: payment.discount,
    total: payment.total,
    refunded: payment.refunded,
    plan: plan ? {
      part: plan.part, parts: plan.parts.length, stallTotal: round2(num(plan.total)),
      paid: round2(plan.parts.filter((row) => row.paid).reduce((sum, row) => sum + num(row.amount), 0)),
      left: round2(plan.parts.filter((row) => !row.paid).reduce((sum, row) => sum + num(row.amount), 0)),
    } : null,
  };
}
