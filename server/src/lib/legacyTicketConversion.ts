import { randomUUID } from "crypto";
import type { EventTicketOrderStatus, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { freshTicketQr } from "./eventTicketIssuance";
import { syncLegacyTicketTypeToEventTicketType } from "./eventMapping";
import { getActivePricingVersion } from "./pricingVersion";

/**
 * Converts old exhibition bookings (ticket_bookings, one row per group with one QR) into Event ticket orders:
 * one order + one reservation (visit date, quantity) + one ticket per person on the exhibition's linked event.
 * Door check-ins are copied, and the group's old QR stays valid as `legacy_qr_code` on its first ticket.
 *
 * Nothing here deletes or changes the old rows, so the conversion can be undone by deleting the orders that carry
 * `legacy_ticket_booking_id` (see `undoLegacyTicketConversion`). A booking already converted is skipped, so
 * running it twice is safe. Each booking converts in its own transaction and is checked before it commits.
 */

export type ConversionSkipReason = "no_linked_event" | "no_ticket_type" | "no_buyer_account" | "payment_in_use";

export type ConversionReport = {
  dryRun: boolean;
  examined: number;
  converted: number;
  alreadyConverted: number;
  skipped: Array<{ bookingId: string; reason: ConversionSkipReason }>;
  /** Totals over the bookings converted (or, in a dry run, that would be converted). */
  before: ConversionTotals;
  /** The same totals read back from the new rows. Equal to `before` when the conversion is complete. */
  after: ConversionTotals;
};

export type ConversionTotals = { orders: number; tickets: number; amount: number; checkedInTickets: number; checkIns: number };

const emptyTotals = (): ConversionTotals => ({ orders: 0, tickets: 0, amount: 0, checkedInTickets: 0, checkIns: 0 });

/** Old payment status → the order status the Event checkout would have ended in. */
export function orderStatusForLegacyPayment(status: PaymentStatus): EventTicketOrderStatus {
  switch (status) {
    case "paid":
    case "partially_refunded":
      return "PAID";
    case "refunded":
      return "REFUNDED";
    case "failed":
      return "FAILED";
    case "cancelled":
      return "CANCELLED";
    default:
      return "PAYMENT_PENDING";
  }
}

/** Tickets exist only for orders that were paid at some point (refunded ones keep their tickets, marked refunded). */
function issuesTickets(status: EventTicketOrderStatus) {
  return status === "PAID" || status === "REFUNDED";
}

const bookingInclude = {
  exhibition: { select: { id: true, eventId: true, organizerId: true } },
  buyerUser: { select: { id: true, email: true, fullName: true } },
  payment: { select: { id: true, amount: true, eventTicketOrder: { select: { id: true } } } },
  checkIns: { orderBy: { scannedAt: "asc" as const } },
} satisfies Prisma.TicketBookingInclude;

type LegacyBooking = Prisma.TicketBookingGetPayload<{ include: typeof bookingInclude }>;

async function findBuyer(tx: Prisma.TransactionClient, booking: LegacyBooking) {
  if (booking.buyerUser) return booking.buyerUser;
  if (!booking.attendeeEmail) return null;
  return tx.user.findFirst({
    where: { email: { equals: booking.attendeeEmail.trim(), mode: "insensitive" } },
    select: { id: true, email: true, fullName: true },
  });
}

/** Who a copied door scan is credited to when the old row lost its scanner: the organizer's owner. */
async function fallbackScanner(tx: Prisma.TransactionClient, organizerId: string) {
  const owner = await tx.organizerMembership.findFirst({
    where: { organizerId, role: "owner" },
    orderBy: { createdAt: "asc" },
    select: { userId: true },
  });
  if (owner) return owner.userId;
  const organizer = await tx.organizer.findUnique({ where: { id: organizerId }, select: { bootstrappedByUserId: true } });
  return organizer?.bootstrappedByUserId ?? null;
}

function expectedFor(booking: LegacyBooking): ConversionTotals {
  const status = orderStatusForLegacyPayment(booking.paymentStatus);
  const tickets = issuesTickets(status) ? booking.quantity : 0;
  const checkedIn = tickets > 0 && status === "PAID" && booking.checkInStatus;
  return {
    orders: 1,
    tickets,
    amount: Number(booking.amountPaid),
    checkedInTickets: checkedIn ? tickets : 0,
    checkIns: tickets > 0 ? booking.checkIns.length * tickets : 0,
  };
}

async function totalsForOrder(tx: Prisma.TransactionClient, orderId: string): Promise<ConversionTotals> {
  const order = await tx.eventTicketOrder.findUniqueOrThrow({
    where: { id: orderId },
    select: { subtotal: true, discountAmount: true },
  });
  const [tickets, checkedInTickets, checkIns] = await Promise.all([
    tx.eventTicket.count({ where: { eventTicketOrderId: orderId } }),
    tx.eventTicket.count({ where: { eventTicketOrderId: orderId, status: "USED" } }),
    tx.eventTicketCheckIn.count({ where: { eventTicket: { eventTicketOrderId: orderId } } }),
  ]);
  return {
    orders: 1,
    tickets,
    amount: Number(order.subtotal) - Number(order.discountAmount),
    checkedInTickets,
    checkIns,
  };
}

function addTotals(into: ConversionTotals, add: ConversionTotals) {
  into.orders += add.orders;
  into.tickets += add.tickets;
  into.amount = Math.round((into.amount + add.amount) * 100) / 100;
  into.checkedInTickets += add.checkedInTickets;
  into.checkIns += add.checkIns;
}

function sameTotals(a: ConversionTotals, b: ConversionTotals) {
  return a.orders === b.orders && a.tickets === b.tickets && Math.abs(a.amount - b.amount) < 0.005
    && a.checkedInTickets === b.checkedInTickets && a.checkIns === b.checkIns;
}

class DryRunRollback extends Error {}

async function convertOne(
  tx: Prisma.TransactionClient,
  booking: LegacyBooking,
  pricingVersionId: string,
): Promise<{ orderId: string } | { skip: ConversionSkipReason }> {
  const eventId = booking.exhibition.eventId;
  if (!eventId) return { skip: "no_linked_event" };
  if (!booking.ticketTypeId) return { skip: "no_ticket_type" };
  const buyer = await findBuyer(tx, booking);
  if (!buyer) return { skip: "no_buyer_account" };
  if (booking.payment?.eventTicketOrder) return { skip: "payment_in_use" };

  await syncLegacyTicketTypeToEventTicketType(tx, eventId, booking.ticketTypeId);
  const ticketType = await tx.eventTicketType.findUnique({ where: { legacyTicketTypeId: booking.ticketTypeId }, select: { id: true } });
  if (!ticketType) return { skip: "no_ticket_type" };

  const status = orderStatusForLegacyPayment(booking.paymentStatus);
  const unitPrice = Number(booking.unitPrice);
  const subtotal = Math.round(unitPrice * booking.quantity * 100) / 100;
  const amountPaid = Number(booking.amountPaid);
  const discountAmount = Math.max(0, Math.round((subtotal - amountPaid) * 100) / 100);
  const attendeeName = booking.attendeeName?.trim() || buyer.fullName?.trim() || buyer.email;
  const attendeeEmail = booking.attendeeEmail?.trim() || buyer.email;

  // Old free bookings and fixtures may have no payment row; an order always needs one.
  const paymentId = booking.payment?.id ?? (await tx.payment.create({
    data: {
      amount: amountPaid,
      baseAmount: amountPaid,
      organizerAmount: amountPaid,
      currency: "INR",
      provider: amountPaid === 0 ? "free" : "legacy",
      status: booking.paymentStatus,
      pricingVersionId,
      createdAt: booking.createdAt,
    },
    select: { id: true },
  })).id;
  const totalAmount = booking.payment ? Number(booking.payment.amount) : amountPaid;

  const order = await tx.eventTicketOrder.create({
    data: {
      eventId,
      userId: buyer.id,
      paymentId,
      quantity: booking.quantity,
      unitPrice,
      subtotal,
      discountAmount,
      totalAmount,
      currency: "INR",
      status,
      legacyTicketBookingId: booking.id,
      createdAt: booking.createdAt,
    },
    select: { id: true },
  });

  await tx.eventTicketReservation.create({
    data: {
      eventTicketTypeId: ticketType.id,
      eventId,
      userId: buyer.id,
      attendeeName,
      attendeeEmail,
      attendeePhone: booking.attendeePhone,
      visitDate: booking.visitDate,
      quantity: booking.quantity,
      unitPrice,
      currency: "INR",
      status: status === "PAID" || status === "REFUNDED" ? "CONVERTED" : status === "PAYMENT_PENDING" ? "EXPIRED" : "CANCELLED",
      expiresAt: booking.createdAt,
      eventRegistrationId: booking.eventRegistrationId,
      orderId: order.id,
      createdAt: booking.createdAt,
    },
  });

  if (!issuesTickets(status)) return { orderId: order.id };

  // The old system checked a whole group in with one scan, so every ticket of a checked-in group is used.
  const used = status === "PAID" && booking.checkInStatus;
  const checkedInAt = used ? booking.checkInTime ?? booking.checkIns.at(-1)?.scannedAt ?? booking.updatedAt : null;
  const scanner = booking.checkIns.some((scan) => !scan.scannedByUserId)
    ? await fallbackScanner(tx, booking.exhibition.organizerId)
    : null;

  for (let index = 0; index < booking.quantity; index += 1) {
    const ticketId = randomUUID();
    const { ticketCode, qrTokenHash } = freshTicketQr(ticketId);
    await tx.eventTicket.create({
      data: {
        id: ticketId,
        eventId,
        eventTicketOrderId: order.id,
        eventTicketTypeId: ticketType.id,
        userId: buyer.id,
        attendeeName: booking.quantity > 1 && index > 0 ? `${attendeeName} (guest ${index})` : attendeeName,
        attendeeEmail,
        attendeePhone: booking.attendeePhone,
        ticketCode,
        qrTokenHash,
        legacyQrCode: index === 0 ? booking.qrCode : null,
        status: status === "REFUNDED" ? "REFUNDED" : used ? "USED" : "ACTIVE",
        issuedAt: booking.createdAt,
        checkedInAt,
        refundedAt: status === "REFUNDED" ? booking.updatedAt : null,
        createdAt: booking.createdAt,
      },
    });
    for (const scan of booking.checkIns) {
      const scannedByUserId = scan.scannedByUserId ?? scanner;
      if (!scannedByUserId) throw new Error(`LEGACY_CHECK_IN_WITHOUT_SCANNER:${booking.id}`);
      await tx.eventTicketCheckIn.create({
        data: {
          eventTicketId: ticketId,
          eventId,
          scannedByUserId,
          method: scan.method === "manual" ? "MANUAL" : "QR",
          scannedAt: scan.scannedAt,
          createdAt: scan.scannedAt,
        },
      });
    }
  }
  return { orderId: order.id };
}

export async function convertLegacyTicketBookings(options: { dryRun?: boolean; exhibitionId?: string } = {}): Promise<ConversionReport> {
  const dryRun = options.dryRun ?? false;
  const report: ConversionReport = { dryRun, examined: 0, converted: 0, alreadyConverted: 0, skipped: [], before: emptyTotals(), after: emptyTotals() };
  const pricingVersionId = (await getActivePricingVersion()).id;

  const bookingIds = await prisma.ticketBooking.findMany({
    where: options.exhibitionId ? { exhibitionId: options.exhibitionId } : {},
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });

  for (const { id } of bookingIds) {
    report.examined += 1;
    try {
      await prisma.$transaction(async (tx) => {
        const done = await tx.eventTicketOrder.findUnique({ where: { legacyTicketBookingId: id }, select: { id: true } });
        if (done) {
          report.alreadyConverted += 1;
          return;
        }
        const booking = await tx.ticketBooking.findUniqueOrThrow({ where: { id }, include: bookingInclude });
        const result = await convertOne(tx, booking, pricingVersionId);
        if ("skip" in result) {
          report.skipped.push({ bookingId: id, reason: result.skip });
          return;
        }
        const expected = expectedFor(booking);
        const actual = await totalsForOrder(tx, result.orderId);
        if (!sameTotals(expected, actual)) {
          throw new Error(`LEGACY_CONVERSION_MISMATCH:${id}:${JSON.stringify({ expected, actual })}`);
        }
        addTotals(report.before, expected);
        addTotals(report.after, actual);
        report.converted += 1;
        if (dryRun) throw new DryRunRollback();
      }, { timeout: 60_000 });
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error;
    }
  }
  return report;
}

/** Removes everything a conversion created, leaving the old bookings as they always were. */
export async function undoLegacyTicketConversion(options: { exhibitionId?: string } = {}) {
  return prisma.$transaction(async (tx) => {
    const orders = await tx.eventTicketOrder.findMany({
      where: {
        legacyTicketBookingId: options.exhibitionId
          ? { in: (await tx.ticketBooking.findMany({ where: { exhibitionId: options.exhibitionId }, select: { id: true } })).map((b) => b.id) }
          : { not: null },
      },
      select: { id: true, paymentId: true, legacyTicketBookingId: true },
    });
    if (orders.length === 0) return { orders: 0 };
    const orderIds = orders.map((order) => order.id);
    const bookings = await tx.ticketBooking.findMany({
      where: { id: { in: orders.map((order) => order.legacyTicketBookingId!) } },
      select: { paymentId: true },
    });
    const keptPayments = new Set(bookings.map((booking) => booking.paymentId).filter(Boolean));
    await tx.eventTicketCheckIn.deleteMany({ where: { eventTicket: { eventTicketOrderId: { in: orderIds } } } });
    await tx.eventTicket.deleteMany({ where: { eventTicketOrderId: { in: orderIds } } });
    await tx.eventTicketReservation.deleteMany({ where: { orderId: { in: orderIds } } });
    await tx.eventTicketOrder.deleteMany({ where: { id: { in: orderIds } } });
    // Payments made only for the conversion (bookings that had none) go too; the old bookings' own payments stay.
    const createdPayments = orders.map((order) => order.paymentId).filter((id) => !keptPayments.has(id));
    if (createdPayments.length) await tx.payment.deleteMany({ where: { id: { in: createdPayments } } });
    return { orders: orders.length };
  }, { timeout: 60_000 });
}
