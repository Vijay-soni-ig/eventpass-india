import { randomUUID } from "crypto";
import type { EventTicketOrderStatus, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { freshTicketQr } from "./eventTicketIssuance";
import { linkNewEventToExhibition, syncLegacyTicketTypeToEventTicketType } from "./eventMapping";
import { getActivePricingVersion } from "./pricingVersion";

/**
 * Converts old exhibition bookings (ticket_bookings, one row per group with one QR) into Event ticket orders:
 * one order + one reservation (visit date, quantity) + one ticket per person on the exhibition's linked event.
 * Door check-ins are copied, and the group's old QR stays valid as `legacy_qr_code` on its first ticket.
 *
 * A converted booking is MOVED, not copied: its row, its door scans and the leads that pointed at it are kept whole
 * in `legacy_ticket_booking_archive`, and the booking is deleted. That way no screen that still adds old bookings to
 * new tickets can count it twice, and no payment belongs to both a booking and an order. `undoLegacyTicketConversion`
 * puts every archived booking back exactly and removes what the conversion created. Each booking converts in its own
 * transaction and is checked before it commits; running the conversion again only picks up bookings still left.
 */

export type ConversionSkipReason = "no_ticket_type" | "no_buyer_account" | "payment_in_use";

export type ConversionReport = {
  dryRun: boolean;
  examined: number;
  converted: number;
  alreadyConverted: number;
  /** Exhibitions that had no Event yet and were given one (as the event backfill does) so their bookings could move. */
  linkedExhibitions: string[];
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
): Promise<{ orderId: string; linkedExhibition: boolean } | { skip: ConversionSkipReason }> {
  if (!booking.ticketTypeId) return { skip: "no_ticket_type" };
  const buyer = await findBuyer(tx, booking);
  if (!buyer) return { skip: "no_buyer_account" };
  if (booking.payment?.eventTicketOrder) return { skip: "payment_in_use" };
  let eventId = booking.exhibition.eventId;
  let linkedExhibition = false;
  if (!eventId) {
    // An exhibition from before every exhibition had an Event: link it exactly as the event backfill does.
    // Undo leaves this link in place; it is what the app does for every exhibition anyway.
    const exhibition = await tx.exhibition.findUniqueOrThrow({ where: { id: booking.exhibition.id } });
    await linkNewEventToExhibition(tx, exhibition);
    eventId = (await tx.exhibition.findUniqueOrThrow({ where: { id: exhibition.id }, select: { eventId: true } })).eventId!;
    linkedExhibition = true;
  }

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

  if (!issuesTickets(status)) return { orderId: order.id, linkedExhibition };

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
        legacyQrCode: index === 0 ? booking.qrCode.toLowerCase() : null,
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
  return { orderId: order.id, linkedExhibition };
}

export async function convertLegacyTicketBookings(options: { dryRun?: boolean; exhibitionId?: string; bookingId?: string } = {}): Promise<ConversionReport> {
  const dryRun = options.dryRun ?? false;
  const report: ConversionReport = { dryRun, examined: 0, converted: 0, alreadyConverted: 0, linkedExhibitions: [], skipped: [], before: emptyTotals(), after: emptyTotals() };
  const pricingVersionId = (await getActivePricingVersion()).id;

  const bookingIds = await prisma.ticketBooking.findMany({
    where: {
      ...(options.exhibitionId ? { exhibitionId: options.exhibitionId } : {}),
      ...(options.bookingId ? { id: options.bookingId } : {}),
    },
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
        await archiveBooking(tx, booking, result.orderId);
        if (result.linkedExhibition && !report.linkedExhibitions.includes(booking.exhibition.id)) report.linkedExhibitions.push(booking.exhibition.id);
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

type ArchivedLead = { id: string; visitorName: string | null; visitorEmail: string | null; visitorPhone: string | null };

/** Keeps the booking, its scans and its leads' contact fields whole, then deletes the booking (scans cascade). */
async function archiveBooking(tx: Prisma.TransactionClient, booking: LegacyBooking, orderId: string) {
  const { exhibition: _exhibition, buyerUser: _buyer, payment: _payment, checkIns, ...row } = booking;
  const leads = await tx.lead.findMany({
    where: { ticketBookingId: booking.id },
    select: { id: true, visitorName: true, visitorEmail: true, visitorPhone: true },
  });
  // Leads lose their link to the booking; keep the visitor's contact on the lead itself so lists still show it.
  for (const lead of leads) {
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        visitorName: lead.visitorName ?? booking.attendeeName,
        visitorEmail: lead.visitorEmail ?? booking.attendeeEmail,
        visitorPhone: lead.visitorPhone ?? booking.attendeePhone,
      },
    });
  }
  await tx.legacyTicketBookingArchive.create({
    data: {
      id: booking.id,
      orderId,
      booking: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue,
      checkIns: JSON.parse(JSON.stringify(checkIns)) as Prisma.InputJsonValue,
      leads: leads as unknown as Prisma.InputJsonValue,
    },
  });
  await tx.ticketBooking.delete({ where: { id: booking.id } });
}

/** Puts archived bookings back exactly as they were and removes everything the conversion created for them. */
export async function undoLegacyTicketConversion(options: { exhibitionId?: string } = {}) {
  const archived = await prisma.legacyTicketBookingArchive.findMany({
    where: options.exhibitionId ? { booking: { path: ["exhibitionId"], equals: options.exhibitionId } } : {},
    orderBy: { archivedAt: "asc" },
  });
  for (const entry of archived) {
    await prisma.$transaction(async (tx) => {
      const booking = entry.booking as Prisma.TicketBookingUncheckedCreateInput;
      const order = await tx.eventTicketOrder.findUnique({ where: { id: entry.orderId }, select: { id: true, paymentId: true } });
      if (order) {
        await tx.eventTicketCheckIn.deleteMany({ where: { eventTicket: { eventTicketOrderId: order.id } } });
        await tx.eventTicket.deleteMany({ where: { eventTicketOrderId: order.id } });
        await tx.eventTicketReservation.deleteMany({ where: { orderId: order.id } });
        await tx.eventTicketOrder.delete({ where: { id: order.id } });
        // A payment made only for the conversion (the booking had none) goes too; the booking's own payment stays.
        if (order.paymentId !== booking.paymentId) await tx.payment.delete({ where: { id: order.paymentId } });
      }
      await tx.ticketBooking.create({ data: booking });
      const scans = entry.checkIns as unknown as Prisma.CheckInCreateManyInput[];
      if (scans.length) await tx.checkIn.createMany({ data: scans });
      for (const lead of entry.leads as unknown as ArchivedLead[]) {
        await tx.lead.updateMany({
          where: { id: lead.id },
          data: { ticketBookingId: entry.id, visitorName: lead.visitorName, visitorEmail: lead.visitorEmail, visitorPhone: lead.visitorPhone },
        });
      }
      await tx.legacyTicketBookingArchive.delete({ where: { id: entry.id } });
    }, { timeout: 60_000 });
  }
  return { orders: archived.length };
}

/**
 * Converts whatever old bookings are left when the API starts, so a deployment needs no manual step: the old ticket
 * routes are gone, and a booking only reaches its holder, the door and the reports once it is an Event order.
 * One API instance does it (a transaction-scoped advisory lock); the others skip. Returns null when there was nothing
 * to do or another instance is on it.
 */
export async function convertRemainingLegacyTicketBookings(options: { exhibitionId?: string } = {}): Promise<ConversionReport | null> {
  const where = options.exhibitionId ? { exhibitionId: options.exhibitionId } : {};
  if ((await prisma.ticketBooking.count({ where })) === 0) return null;
  return prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(4120871) AS "locked"`;
      if (!locked) return null;
      return convertLegacyTicketBookings(options);
    },
    { maxWait: 10_000, timeout: 60 * 60_000 },
  );
}
