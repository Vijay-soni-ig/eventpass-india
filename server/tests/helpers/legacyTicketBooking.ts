import { prisma } from "../../src/lib/prisma";
import { createOrderForPayment, pricingBreakdownToPaymentData } from "../../src/lib/paymentService";
import { calculatePricing } from "../../src/lib/pricingEngine";

/**
 * Seeds a legacy TicketBooking (plus its Payment) directly, the way the removed POST /api/bookings/tickets used to.
 *
 * Tickets are now bought only through the Event checkout, but bookings made earlier still exist in production and
 * must stay readable, scannable, refundable and counted. Suites that exercise that downstream behaviour (check-in,
 * scanner, refunds, ownership, reporting) need such a booking as a fixture. This writes the same rows the old
 * endpoint wrote; it checks no plan limits and no stock, so a test controls the state it wants.
 *
 *  - free ticket (unit price 0): payment is created already "paid" (provider "free"), booking "paid".
 *  - priced ticket: a real payment + gateway order is opened (mock provider in tests), booking "created",
 *    exactly like the old flow, so a test can settle it with /api/payments/:id/mock-complete.
 */
export async function createLegacyTicketBooking(input: {
  buyerUserId: string;
  exhibitionId: string;
  ticketTypeId: string;
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone?: string;
  quantity?: number;
  visitDate?: string;
  registrationId?: string;
  idempotencyKey?: string | null;
}) {
  const quantity = input.quantity ?? 1;
  const ticketType = await prisma.ticketType.findUniqueOrThrow({
    where: { id: input.ticketTypeId },
    include: { exhibition: { select: { organizerId: true, event: { select: { ticketProcessingFeePaidBy: true } } } } },
  });
  const unitPrice = Number(ticketType.price);
  const amount = unitPrice * quantity;

  const opened =
    amount === 0
      ? {
          payment: await prisma.payment.create({
            data: { ...pricingBreakdownToPaymentData(await calculatePricing(0)), currency: "INR", provider: "free", status: "paid" },
          }),
          order: null,
        }
      : await createOrderForPayment({
          baseAmount: amount,
          processingFeePaidBy: ticketType.exhibition.event?.ticketProcessingFeePaidBy,
          organizerId: ticketType.exhibition.organizerId,
          notes: { exhibitionId: input.exhibitionId, ticketTypeId: input.ticketTypeId, buyerUserId: input.buyerUserId },
        });

  const booking = await prisma.ticketBooking.create({
    data: {
      exhibitionId: input.exhibitionId,
      ticketTypeId: input.ticketTypeId,
      buyerUserId: input.buyerUserId,
      quantity,
      unitPrice,
      amountPaid: amount,
      paymentStatus: amount === 0 ? "paid" : "created",
      paymentId: opened.payment.id,
      eventRegistrationId: input.registrationId,
      idempotencyKey: input.idempotencyKey ?? null,
      visitDate: input.visitDate ? new Date(input.visitDate) : undefined,
      attendeeName: input.attendeeName,
      attendeeEmail: input.attendeeEmail,
      attendeePhone: input.attendeePhone,
    },
  });
  return { booking, payment: opened.payment, order: opened.order };
}
