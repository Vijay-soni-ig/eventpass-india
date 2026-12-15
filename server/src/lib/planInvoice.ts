import type { InvoiceLine, InvoiceParty } from "./exhibitorInvoice";
import { prisma } from "./prisma";

/**
 * Invoice for a plan an organizer bought from ExhibitTix, built only from the stored purchase
 * (list price, discounts, amount paid). No GST line: ExhibitTix is not GST-registered yet
 * (decision 2026-12-04), so this is a payment invoice, not a statutory tax invoice.
 * The reference is derived from the purchase id, not a statutory sequential series.
 */
export interface PlanInvoice {
  invoiceNumber: string;
  issuedAt: string;
  status: "paid" | "refunded";
  currency: string;
  seller: InvoiceParty;
  buyer: InvoiceParty;
  plan: { name: string; periodStart: string | null; periodEnd: string | null };
  lines: InvoiceLine[];
  subtotal: number;
  platformFee: null;
  tax: null;
  discount: number;
  total: number;
  refunded: number;
}

export class PlanInvoiceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export async function buildPlanInvoice(organizerId: string, purchaseId: string): Promise<PlanInvoice> {
  // Scoped by organizer: a purchase of another organizer is simply "not found".
  const purchase = await prisma.planPurchase.findFirst({
    where: { id: purchaseId, organizerId },
    include: { plan: { select: { name: true } }, organizer: { select: { name: true, address: true, gst: true, pan: true } } },
  });
  if (!purchase) throw new PlanInvoiceError(404, "Purchase not found");
  if ((purchase.status !== "paid" && purchase.status !== "refunded") || !purchase.paidAt) {
    throw new PlanInvoiceError(409, "An invoice is available once the purchase is paid.");
  }
  const settings = await prisma.platformSettings.findUnique({ where: { id: "singleton" } });
  const listPrice = Number(purchase.listPrice);
  const discount = round2(Number(purchase.discountAmount) + Number(purchase.referralCreditAmount));
  const total = round2(Number(purchase.amount));
  return {
    invoiceNumber: `PLAN-${purchase.id.slice(0, 8).toUpperCase()}`,
    issuedAt: purchase.paidAt.toISOString(),
    status: purchase.status === "refunded" ? "refunded" : "paid",
    currency: purchase.currency,
    seller: { name: settings?.platformName || "ExhibitTix", address: settings?.supportAddress ?? null, gstin: null, pan: null },
    buyer: { name: purchase.organizer.name, address: purchase.organizer.address, gstin: purchase.organizer.gst, pan: purchase.organizer.pan },
    plan: { name: purchase.plan.name, periodStart: purchase.periodStart?.toISOString() ?? null, periodEnd: purchase.periodEnd?.toISOString() ?? null },
    lines: [{ description: `${purchase.plan.name} plan`, quantity: 1, unitPrice: listPrice, amount: listPrice }],
    subtotal: listPrice,
    platformFee: null,
    tax: null,
    discount,
    total,
    refunded: purchase.status === "refunded" ? total : 0,
  };
}
