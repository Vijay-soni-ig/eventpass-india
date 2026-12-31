import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { buildStallInvoice, type StallInvoice } from "./exhibitorInvoice";
import { renderStallInvoicePdf } from "./stallInvoicePdf";

/** What an invoice needs from a stall booking. Shared by the invoice page and the confirmation email. */
export const STALL_INVOICE_INCLUDE = {
  payment: { include: { pricingVersion: { select: { taxPercent: true } } } },
  stall: true,
  addOnItems: true,
  instalment: { include: { schedule: { include: { instalments: { orderBy: { number: "asc" } } } } } },
  exhibition: { include: { organizer: { select: { name: true, address: true, gst: true, pan: true } }, event: { select: { title: true, venue: true, city: true, startDate: true, endDate: true } } } },
} satisfies Prisma.StallBookingInclude;

export type StallInvoiceBooking = Prisma.StallBookingGetPayload<{ include: typeof STALL_INVOICE_INCLUDE }>;
export type StallInvoiceBuyer = { companyName: string | null; address: string | null; gst: string | null; pan: string | null } | null;

export function stallInvoiceFromBooking(booking: StallInvoiceBooking, business: StallInvoiceBuyer): StallInvoice {
  const payment = booking.payment!;
  const event = booking.exhibition.event;
  return buildStallInvoice({
    paymentId: payment.id,
    paymentStatus: payment.status,
    currency: payment.currency,
    paidAt: payment.updatedAt,
    baseAmount: payment.baseAmount,
    platformFeeAmount: payment.platformFeeAmount,
    feePaidBy: payment.feePaidBy,
    gatewayFeeAmount: payment.gatewayFeeAmount,
    processingFeePaidBy: payment.processingFeePaidBy,
    taxAmount: payment.taxAmount,
    taxPercent: payment.pricingVersion?.taxPercent ?? null,
    discountAmount: payment.discountAmount,
    amount: payment.amount,
    refundedAmount: payment.refundedAmount,
    stall: { code: booking.stall.code, stallType: booking.stall.stallType, size: booking.stall.size, price: booking.stall.price },
    addOns: booking.addOnItems.map((item) => ({ name: item.name, quantity: item.quantity, unitPrice: item.unitPrice, lineTotal: item.lineTotal })),
    plan: booking.instalment ? { part: booking.instalment.number, total: booking.instalment.schedule.totalAmount, parts: booking.instalment.schedule.instalments.map((row) => ({ number: row.number, amount: row.amount, paid: row.status === "PAID" })) } : null,
    exhibition: {
      name: event?.title ?? booking.exhibition.name,
      venue: event?.venue ?? booking.exhibition.venue,
      city: event?.city ?? booking.exhibition.city,
      startDate: event?.startDate ?? booking.exhibition.startDate,
      endDate: event?.endDate ?? booking.exhibition.endDate,
    },
    seller: { name: booking.exhibition.organizer.name, address: booking.exhibition.organizer.address, gstin: booking.exhibition.organizer.gst, pan: booking.exhibition.organizer.pan },
    buyer: { name: business?.companyName ?? "Exhibitor", address: business?.address ?? null, gstin: business?.gst ?? null, pan: business?.pan ?? null },
  });
}

/**
 * The invoice PDF attached to the "stall booked" email, made fresh at send time. Only a paid booking
 * that belongs to the participation the email is about; anything else returns null (no attachment).
 */
export async function stallInvoicePdfForEmail(payload: Record<string, unknown>, participationId: string): Promise<Array<{ filename: string; content: Buffer }>> {
  const paymentId = typeof payload.paymentId === "string" ? payload.paymentId : null;
  if (!paymentId) return [];
  // A receipt that cannot be drawn must not stop the confirmation email itself.
  try {
    return await buildAttachment(paymentId, participationId);
  } catch (error) {
    console.error("[stall-invoice-pdf] could not attach the invoice", error);
    return [];
  }
}

async function buildAttachment(paymentId: string, participationId: string): Promise<Array<{ filename: string; content: Buffer }>> {
  const participation = await prisma.exhibitionExhibitor.findUnique({ where: { id: participationId }, select: { exhibitorBusinessId: true } });
  if (!participation) return [];
  const booking = await prisma.stallBooking.findFirst({
    where: { exhibitionExhibitorId: participationId, paymentId, payment: { is: { status: { in: ["paid", "partially_refunded"] } } } },
    include: STALL_INVOICE_INCLUDE,
  });
  if (!booking?.payment) return [];
  const business = await prisma.exhibitorBusiness.findUnique({ where: { id: participation.exhibitorBusinessId }, select: { companyName: true, address: true, gst: true, pan: true } });
  const invoice = stallInvoiceFromBooking(booking, business);
  return [{ filename: `ExhibitTix-invoice-${invoice.invoiceNumber}.pdf`, content: await renderStallInvoicePdf(invoice) }];
}
