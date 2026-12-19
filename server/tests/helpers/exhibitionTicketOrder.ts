import { prisma } from "../../src/lib/prisma";
import { convertLegacyTicketBookings } from "../../src/lib/legacyTicketConversion";
import { createLegacyTicketBooking } from "./legacyTicketBooking";

/**
 * An exhibition visitor ticket order, as it exists once old bookings are converted (lib/legacyTicketConversion.ts):
 * an Event ticket order on the exhibition's linked event, one reservation, and one ticket per person.
 *
 * Built by writing an old-style booking and converting it, so a test gets exactly the rows the conversion produces,
 * including `qrCode` (the old QR, still valid at the door as the first ticket's `legacyQrCode`).
 *
 *  - free ticket: the order is PAID and its tickets are issued.
 *  - priced ticket: the order is PAYMENT_PENDING on a real (mock-provider) payment with a live hold, so a test can
 *    settle it with POST /api/payments/:id/mock-complete, which issues the tickets like any Event checkout.
 */
export async function createExhibitionTicketOrder(input: Parameters<typeof createLegacyTicketBooking>[0]) {
  const legacy = await createLegacyTicketBooking(input);
  const report = await convertLegacyTicketBookings({ bookingId: legacy.booking.id });
  if (report.converted !== 1) throw new Error(`exhibition ticket fixture did not convert: ${JSON.stringify(report.skipped)}`);

  const order = await prisma.eventTicketOrder.findUniqueOrThrow({
    where: { legacyTicketBookingId: legacy.booking.id },
    include: { reservations: true },
  });
  if (order.status === "PAYMENT_PENDING") {
    // A checkout still being paid holds its stock; the conversion only sees abandoned ones, which it expires.
    await prisma.eventTicketReservation.updateMany({
      where: { orderId: order.id },
      data: { status: "ACTIVE", expiresAt: new Date(Date.now() + 15 * 60 * 1000) },
    });
  }
  const tickets = await prisma.eventTicket.findMany({ where: { eventTicketOrderId: order.id }, orderBy: { createdAt: "asc" } });
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: order.paymentId } });
  return {
    order,
    reservation: order.reservations[0],
    tickets,
    payment,
    /** The gateway order opened for a priced ticket (null for a free one). */
    gatewayOrder: legacy.order,
    /** The old-style QR code (a bare UUID) that still opens the door. */
    qrCode: legacy.booking.qrCode,
    eventId: order.eventId,
  };
}

/** The tickets of an order, after a test settled its payment. */
export function ticketsOfOrder(orderId: string) {
  return prisma.eventTicket.findMany({ where: { eventTicketOrderId: orderId }, orderBy: { createdAt: "asc" } });
}

/** Removes fixture orders with everything hanging off them (tickets, scans, holds, refunds, payment, archive row). */
export async function deleteExhibitionTicketOrders(orderIds: string[]) {
  if (orderIds.length === 0) return;
  const orders = await prisma.eventTicketOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, paymentId: true, legacyTicketBookingId: true } });
  const paymentIds = orders.map((order) => order.paymentId);
  const ticketIds = (await prisma.eventTicket.findMany({ where: { eventTicketOrderId: { in: orderIds } }, select: { id: true } })).map((t) => t.id);
  await prisma.eventLead.deleteMany({ where: { ticketId: { in: ticketIds } } });
  await prisma.eventTicketCheckIn.deleteMany({ where: { eventTicketId: { in: ticketIds } } });
  await prisma.refundRequest.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.eventTicket.deleteMany({ where: { id: { in: ticketIds } } });
  await prisma.eventTicketReservation.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orderIds } } });
  await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  const bookingIds = orders.map((order) => order.legacyTicketBookingId).filter((id): id is string => !!id);
  await prisma.legacyTicketBookingArchive.deleteMany({ where: { id: { in: bookingIds } } });
}
