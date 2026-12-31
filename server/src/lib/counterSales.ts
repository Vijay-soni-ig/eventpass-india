import { createHash, randomUUID } from "crypto";
import QRCode from "qrcode";
import { Prisma, type EventCounterPaymentMethod, type EventCounterSaleKind, type EventGuestReason, type User } from "@prisma/client";
import { prisma } from "./prisma";
import { isPlatformAdmin } from "./access";
import { organizerCan } from "./permissions";
import { logAudit } from "./audit";
import { assertCanReserveExhibitionEventTicket, assertWithinEventAttendeeLimit, lockOrganizerForEntitlement } from "./entitlementService";
import { COUNTER_PAYMENT_PROVIDER } from "./directPaymentConstants";
import { counterTicketHolder, unusablePasswordHash } from "./counterHolder";
import { localDayRange } from "./eventDays";
import { eventHasEnded } from "./eventLifecycle";
import { countSeatsOfType, holdSeats, syncSeatCapacity } from "./eventSeats";
import { buildQrPayload } from "./eventTicketIssuance";
import { HoldStockError, heldVisitDate, loadTicketTypeForHold, RESERVATION_TTL_MINUTES, type TicketTypeForHold } from "./eventTicketHolds";
import { takeBackKeptSeats } from "./keptBackSeats";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { applyPaymentOutcome, pricingBreakdownToPaymentData } from "./paymentService";
import { calculatePricing } from "./pricingEngine";
import { requestRefund } from "./refundService";
import { getTicketInventoryUsage } from "./ticketInventory";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

/** The most tickets one counter sale can hold, as for an order made online. */
export const MAX_COUNTER_TICKETS = 100;
/** How long a seller can take back a sale of their own without someone who manages payments. */
export const UNDO_MINUTES = 30;

const QR_IMAGE = { errorCorrectionLevel: "M", margin: 1, width: 240 } as const;

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export class CounterSaleError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

export interface CounterAccess {
  eventId: string;
  organizerId: string;
  /** May sell and give tickets. */
  sell: boolean;
  /** Sees every seller's sales and money; without it a seller sees only their own. */
  seeAll: boolean;
  /** May undo any sale at any time. */
  manage: boolean;
}

/** What this person may do at the counter of an event, or null when that is nothing (or the event is not theirs). */
export async function counterAccess(db: Db, eventId: string, user: User): Promise<CounterAccess | null> {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { id: true, organizerId: true } });
  if (!event) return null;
  if (isPlatformAdmin(user)) return { eventId, organizerId: event.organizerId, sell: true, seeAll: true, manage: true };
  const member = await db.organizerMembership.findFirst({
    where: { organizerId: event.organizerId, userId: user.id, status: "active", organizer: { suspended: false } },
    select: { role: true, customPermissions: true },
  });
  if (!member) return null;
  const access = { eventId, organizerId: event.organizerId, sell: organizerCan(member, "ticket:sell"), seeAll: organizerCan(member, "payment:view"), manage: organizerCan(member, "payment:manage") };
  return access.sell || access.seeAll ? access : null;
}

// ---------------------------------------------------------------------------
// Can the counter sell for this event?
// ---------------------------------------------------------------------------

const COUNTER_EVENT = {
  id: true, title: true, eventType: true, status: true, archivedAt: true, startDate: true, endDate: true, timezone: true,
  exhibition: { select: { id: true, status: true } },
  moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } },
} satisfies Prisma.EventSelect;
type CounterEvent = Prisma.EventGetPayload<{ select: typeof COUNTER_EVENT }>;

export function loadCounterEvent(db: Db, eventId: string) {
  return db.event.findUnique({ where: { id: eventId }, select: COUNTER_EVENT });
}

/** Why the counter is closed, or null when it is open. Whether tickets are on sale online makes no difference. */
export function counterClosed(event: CounterEvent, now: Date): { code: string; message: string } | null {
  if (event.archivedAt) return { code: "EVENT_ARCHIVED", message: "This event is in the archive. Restore it to sell tickets." };
  if (event.status === "CANCELLED") return { code: "EVENT_CANCELLED", message: "This event is cancelled, so no tickets can be sold for it." };
  if (eventHasEnded(event, now)) return { code: "EVENT_ENDED", message: "This event is over, so no tickets can be sold for it." };
  if (event.status === "DRAFT") return { code: "EVENT_NOT_PUBLISHED", message: "Publish this event first. Tickets for a draft can't be checked in at the door." };
  if (event.status !== "PUBLISHED") return { code: "EVENT_NOT_PUBLISHED", message: "This event is not live right now, so no tickets can be sold for it." };
  if ((event.eventType === "EXHIBITION" || event.exhibition) && event.exhibition?.status !== "live") {
    return { code: "EVENT_NOT_PUBLISHED", message: "This exhibition is not live yet. Publish it first, then you can sell its tickets here." };
  }
  if (event.moduleEnablements.length === 0) return { code: "TICKETING_DISABLED", message: "Ticketing is switched off for this event. Switch it on in the event's settings." };
  return null;
}

// ---------------------------------------------------------------------------
// Selling
// ---------------------------------------------------------------------------

export interface CounterSaleInput {
  eventId: string;
  kind: EventCounterSaleKind;
  lines: Array<{ eventTicketTypeId: string; quantity: number; seatIds: string[]; /** What this buyer pays for one ticket. */ unitPrice: number }>;
  attendeeName: string;
  attendeeEmail: string | null;
  attendeePhone: string | null;
  visitDate: string | null;
  method: EventCounterPaymentMethod | null;
  reference: string | null;
  guestReason: EventGuestReason | null;
  note: string | null;
}

/**
 * Every ticket of the counter is emailed to an address the seller types. These limits keep an account of a stranger
 * from using it to flood somebody's inbox, or to send mail to a bought list of addresses.
 */
const COUNTER_EMAILS_PER_ADDRESS_A_DAY = 20;
const FREE_COUNTER_EMAILS_A_DAY = 1000;
/** Sales too: what a seller says was paid in cash proves nothing. */
const COUNTER_EMAILS_A_DAY = 3000;

/** The organizer is locked, so two sales at once are counted one after the other. */
async function assertMayEmail(tx: Prisma.TransactionClient, organizerId: string, email: string, free: boolean, now: Date) {
  const since = new Date(now.getTime() - 24 * 60 * 60_000);
  const sales = { createdAt: { gt: since }, event: { organizerId } };
  const toThisAddress = await tx.eventCounterSale.count({ where: { ...sales, order: { reservations: { some: { attendeeEmail: { equals: email, mode: "insensitive" } } } } } });
  if (toThisAddress >= COUNTER_EMAILS_PER_ADDRESS_A_DAY) throw new CounterSaleError(409, "TOO_MANY_FOR_ADDRESS", "This email address already got many tickets today. Leave the email empty, or use another address.");
  const emailed = (order: Prisma.EventTicketOrderWhereInput = {}) => tx.eventCounterSale.count({ where: { ...sales, order: { ...order, reservations: { some: { attendeeEmail: { not: "" } } } } } });
  if ((await emailed()) >= COUNTER_EMAILS_A_DAY || (free && (await emailed({ totalAmount: 0 })) >= FREE_COUNTER_EMAILS_A_DAY)) {
    throw new CounterSaleError(409, "TOO_MANY_EMAILS", "You've reached the number of tickets the counter can email in a day. Leave the email empty and let the buyer photograph the QR code.");
  }
}

export function counterRequestHash(input: CounterSaleInput): string {
  const lines = input.lines
    .map((line) => ({ ...line, seatIds: [...line.seatIds].sort() }))
    .sort((a, b) => (a.eventTicketTypeId < b.eventTicketTypeId ? -1 : 1));
  return createHash("sha256").update(JSON.stringify({ ...input, lines })).digest("hex");
}

async function findReplay(db: Db, userId: string, idempotencyKey: string, requestHash: string): Promise<string | null> {
  const earlier = await db.eventCounterSale.findUnique({ where: { soldByUserId_idempotencyKey: { soldByUserId: userId, idempotencyKey } }, select: { id: true, requestHash: true } });
  if (!earlier) return null;
  if (earlier.requestHash !== requestHash) throw new CounterSaleError(409, "IDEMPOTENCY_KEY_REUSED", "This sale was already made with other details. Start a new sale.");
  return earlier.id;
}

function assertTypeFits(ticket: TicketTypeForHold | null, visitDate: string | null): asserts ticket is TicketTypeForHold {
  if (!ticket || ticket.status === "ARCHIVED") throw new CounterSaleError(404, "TICKET_NOT_FOUND", "One of these ticket types no longer exists. Reload the page and choose again.");
  const exhibition = ticket.event.exhibition;
  if (!exhibition) return;
  if (ticket.legacyTicketType?.exhibitionId !== exhibition.id) throw new CounterSaleError(404, "TICKET_NOT_FOUND", "One of these ticket types no longer exists. Reload the page and choose again.");
  if (ticket.allDays) return;
  if (!visitDate) throw new CounterSaleError(400, "VISIT_DATE_REQUIRED", "Choose the day of the visit.");
  const start = ticket.event.startDate?.toISOString().slice(0, 10);
  const end = ticket.event.endDate?.toISOString().slice(0, 10);
  if ((start && visitDate < start) || (end && visitDate > end)) throw new CounterSaleError(400, "VISIT_DATE_OUT_OF_RANGE", "The day of the visit must be one of the exhibition's days.");
}

/**
 * Sells or gives tickets at the counter. Everything happens in one transaction under the same locks as an online order
 * (organizer, event, ticket types in id order), so a seat or the last ticket can only go to one of them. What an online
 * buyer is held to (the sale window, the limit per order and per person, the companion seat rule, seats kept off sale)
 * is the organizer's own to decide here; capacity, the plan's attendee limit and the end of the event always hold.
 */
export async function createCounterSale(user: User, input: CounterSaleInput, idempotencyKey: string, now = new Date()): Promise<{ saleId: string; replayed: boolean }> {
  const requestHash = counterRequestHash(input);
  const replay = await findReplay(prisma, user.id, idempotencyKey, requestHash);
  if (replay) return { saleId: replay, replayed: true };

  const access = await counterAccess(prisma, input.eventId, user);
  if (!access?.sell) throw new CounterSaleError(404, "EVENT_NOT_FOUND", "Event not found");
  // Slow on purpose, so it is made before any lock is taken.
  const passwordHash = await unusablePasswordHash();
  const lines = [...input.lines].sort((a, b) => (a.eventTicketTypeId < b.eventTicketTypeId ? -1 : 1));
  const typeIds = lines.map((line) => line.eventTicketTypeId);
  const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = round2(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));
  // The price agreed at the counter is the whole price: ExhibitTix takes no fee on money it never sees.
  const pricing = await calculatePricing(subtotal, { noProcessingFee: true });
  const breakdown = { ...pricing, baseAmount: subtotal, platformFeeAmount: 0, gatewayFeeAmount: 0, taxAmount: 0, discountAmount: 0, totalAmount: subtotal, organizerAmount: subtotal, platformRevenueAmount: 0 };

  const result = await prisma.$transaction(async (tx) => {
    await lockOrganizerForEntitlement(tx, access.organizerId);
    // Read again under the lock: the person may have been removed from the team, or the same press may have come twice.
    const current = await counterAccess(tx, input.eventId, user);
    if (!current?.sell || current.organizerId !== access.organizerId) throw new CounterSaleError(404, "EVENT_NOT_FOUND", "Event not found");
    const made = await findReplay(tx, user.id, idempotencyKey, requestHash);
    if (made) return { saleId: made, orderId: null, listPrices: {}, keptBack: 0 };

    await tx.$queryRaw`SELECT /* counter-sale */ "id" FROM "events" WHERE "id" = ${input.eventId} FOR UPDATE`;
    const event = await loadCounterEvent(tx, input.eventId);
    if (!event) throw new CounterSaleError(404, "EVENT_NOT_FOUND", "Event not found");
    const closed = counterClosed(event, now);
    if (closed) throw new CounterSaleError(409, closed.code, closed.message);
    await tx.$queryRaw`SELECT "id" FROM "event_ticket_types" WHERE "id" IN (${Prisma.join(typeIds)}) AND "eventId" = ${input.eventId} ORDER BY "id" FOR UPDATE`;

    const chosen: Array<{ ticket: TicketTypeForHold; line: CounterSaleInput["lines"][number] }> = [];
    for (const line of lines) {
      const ticket = await loadTicketTypeForHold(tx, line.eventTicketTypeId, input.eventId, now);
      assertTypeFits(ticket, input.visitDate);
      const seats = await countSeatsOfType(tx, ticket.id);
      if (seats > 0 && line.seatIds.length !== line.quantity) throw new CounterSaleError(409, "SEATS_REQUIRED", `Choose a seat on the map for each ${ticket.name} ticket.`);
      if (seats === 0 && line.seatIds.length > 0) throw new CounterSaleError(409, "SEATS_NOT_ALLOWED", `${ticket.name} tickets have no seats. Reload the page and choose again.`);
      chosen.push({ ticket, line });
    }
    if (new Set(chosen.map(({ ticket }) => ticket.currency)).size > 1) throw new CounterSaleError(409, "MIXED_CURRENCY", "These tickets are priced in different currencies. Sell them one at a time.");
    if (event.exhibition) await assertCanReserveExhibitionEventTicket(tx, access.organizerId, now);
    if (input.attendeeEmail) await assertMayEmail(tx, access.organizerId, input.attendeeEmail, subtotal === 0, now);
    await assertWithinEventAttendeeLimit(tx, access.organizerId, input.eventId, quantity, now);

    // Seats that were kept off sale come free for this order, and add to the capacity they were taken from.
    const allSeatIds = chosen.flatMap(({ line }) => line.seatIds);
    const kept = allSeatIds.length === 0 ? [] : await tx.eventSeat.findMany({ where: { id: { in: allSeatIds }, eventId: input.eventId, blocked: true }, select: { id: true, eventTicketTypeId: true } });
    if (kept.length > 0) {
      await tx.eventSeat.updateMany({ where: { id: { in: kept.map((seat) => seat.id) } }, data: { blocked: false } });
      for (const { ticket } of chosen) {
        if (kept.some((seat) => seat.eventTicketTypeId === ticket.id)) ticket.capacity = await syncSeatCapacity(tx, ticket.id, ticket.maxPerOrder);
      }
    }
    for (const { ticket, line } of chosen) {
      const usage = await getTicketInventoryUsage(tx, { legacyTicketTypeId: ticket.legacyTicketTypeId, eventTicketTypeId: ticket.id }, now);
      const remaining = ticket.capacity - usage.totalConsumedQuantity;
      if (line.quantity > remaining) throw new HoldStockError(ticket.id, ticket.name, Math.max(0, remaining));
    }

    const holder = await counterTicketHolder(tx, { organizerId: access.organizerId, email: input.attendeeEmail, name: input.attendeeName, phone: input.attendeePhone, passwordHash });
    const currency = chosen[0].ticket.currency;
    const paymentId = randomUUID();
    await tx.payment.create({ data: { ...pricingBreakdownToPaymentData(breakdown), id: paymentId, currency, provider: input.kind === "SALE" ? COUNTER_PAYMENT_PROVIDER : "free", status: "created" } });
    const order = await tx.eventTicketOrder.create({
      data: {
        eventId: input.eventId, userId: holder.id, paymentId, quantity,
        unitPrice: chosen.length === 1 ? chosen[0].line.unitPrice : null,
        subtotal, totalAmount: subtotal, currency, status: "PAYMENT_PENDING", source: "counter",
      },
    });
    const expiresAt = new Date(now.getTime() + RESERVATION_TTL_MINUTES * 60_000);
    for (const { ticket, line } of chosen) {
      const reservation = await tx.eventTicketReservation.create({
        data: {
          eventTicketTypeId: ticket.id, eventId: input.eventId, userId: holder.id, orderId: order.id,
          attendeeName: input.attendeeName, attendeeEmail: input.attendeeEmail ?? "", attendeePhone: input.attendeePhone,
          quantity: line.quantity, visitDate: heldVisitDate(ticket, input.visitDate),
          unitPrice: line.unitPrice, currency, status: "ACTIVE", expiresAt,
        },
      });
      if (line.seatIds.length > 0) await holdSeats(tx, { eventId: input.eventId, ticketTypeId: ticket.id, seatIds: line.seatIds, reservationId: reservation.id, userId: holder.id, now, maxHeldPerUser: Number.MAX_SAFE_INTEGER, byOrganizer: true });
    }
    const sale = await tx.eventCounterSale.create({
      data: {
        orderId: order.id, eventId: input.eventId, kind: input.kind, method: input.method, reference: input.reference, guestReason: input.guestReason, note: input.note,
        soldByUserId: user.id, keptBackSeatIds: kept.map((seat) => seat.id), idempotencyKey, requestHash,
      },
    });
    // The seller has the money in hand, so the order is paid now: tickets, seats and the confirmation follow as they do online.
    const outcome = await applyPaymentOutcome(paymentId, "paid", { providerPaymentId: `${input.kind === "SALE" ? "counter" : "free"}_${paymentId}` }, tx);
    if (!outcome.applied || ("requiresRefund" in outcome && outcome.requiresRefund)) throw new Error("COUNTER_SALE_NOT_SETTLED");
    return { saleId: sale.id, orderId: order.id, listPrices: Object.fromEntries(chosen.map(({ ticket }) => [ticket.id, Number(ticket.price)])), keptBack: kept.length };
  }, { timeout: 20_000, maxWait: 10_000 });

  if (!result.orderId) return { saleId: result.saleId, replayed: true };
  await logAudit({
    actorUserId: user.id, action: input.kind === "SALE" ? "counterSale.sold" : "counterSale.guest_ticket_given", entityType: "EventTicketOrder", entityId: result.orderId,
    metadata: {
      eventId: input.eventId, saleId: result.saleId, method: input.method, guestReason: input.guestReason, totalAmount: subtotal, seatsKeptBack: result.keptBack,
      lines: lines.map((line) => ({ eventTicketTypeId: line.eventTicketTypeId, quantity: line.quantity, unitPrice: line.unitPrice, listPrice: result.listPrices[line.eventTicketTypeId] })),
    },
  });
  return { saleId: result.saleId, replayed: false };
}

// ---------------------------------------------------------------------------
// One sale
// ---------------------------------------------------------------------------

/** One sale with its tickets and their QR codes, or null when this person may not see it. */
export async function loadCounterSale(user: User, saleId: string, now = new Date()) {
  const sale = await prisma.eventCounterSale.findUnique({
    where: { id: saleId },
    include: {
      soldBy: { select: { fullName: true, email: true } },
      event: { select: { title: true } },
      order: {
        include: {
          payment: { select: { id: true, amount: true, refundedAmount: true } },
          reservations: { select: { attendeeName: true, attendeeEmail: true, attendeePhone: true, visitDate: true }, take: 1 },
          tickets: { include: { eventTicketType: { select: { name: true } } }, orderBy: [{ createdAt: "asc" }, { seatLabel: "asc" }, { id: "asc" }] },
        },
      },
    },
  });
  if (!sale) return null;
  const access = await counterAccess(prisma, sale.eventId, user);
  const own = sale.soldByUserId === user.id;
  if (!access || !(access.seeAll || (access.sell && own))) return null;
  const buyer = sale.order.reservations[0];
  const undoUntil = new Date(sale.createdAt.getTime() + UNDO_MINUTES * 60_000);
  return {
    id: sale.id,
    eventId: sale.eventId,
    eventTitle: sale.event.title,
    kind: sale.kind,
    method: sale.method,
    reference: sale.reference,
    guestReason: sale.guestReason,
    note: sale.note,
    soldBy: sale.soldBy?.fullName || sale.soldBy?.email || null,
    soldAt: sale.createdAt,
    orderRef: sale.orderId.slice(0, 8).toUpperCase(),
    paymentId: sale.kind === "SALE" ? sale.order.payment.id : null,
    currency: sale.order.currency,
    total: Number(sale.order.totalAmount),
    returned: Number(sale.order.payment.refundedAmount),
    attendeeName: buyer?.attendeeName ?? "",
    attendeeEmail: buyer?.attendeeEmail || null,
    attendeePhone: buyer?.attendeePhone ?? null,
    visitDate: buyer?.visitDate?.toISOString().slice(0, 10) ?? null,
    canUndo: access.manage || (access.sell && own && now < undoUntil),
    /** Null for someone who may undo it at any time. */
    undoUntil: access.manage ? null : undoUntil,
    tickets: await Promise.all(sale.order.tickets.map(async (ticket) => ({
      id: ticket.id,
      code: ticket.ticketCode,
      status: ticket.status,
      typeName: ticket.eventTicketType.name,
      seatLabel: ticket.seatLabel,
      /** For the buyer to photograph from the seller's screen. */
      qrImage: ticket.status === "ACTIVE" ? await QRCode.toDataURL(buildQrPayload(ticket.id, ticket.ticketCode), QR_IMAGE) : null,
    }))),
  };
}

// ---------------------------------------------------------------------------
// Undoing one
// ---------------------------------------------------------------------------

/**
 * Takes back a sale, or one ticket of it. A paid ticket goes through the normal refund record (the money itself is
 * handed back by the organizer); a guest ticket is cancelled. A ticket used at the door stays as it is.
 */
export async function undoCounterSale(user: User, saleId: string, ticketId: string | null, now = new Date()): Promise<{ returned: number }> {
  const sale = await prisma.eventCounterSale.findUnique({
    where: { id: saleId },
    select: { id: true, eventId: true, kind: true, soldByUserId: true, createdAt: true, orderId: true, event: { select: { title: true, organizerId: true } }, order: { select: { paymentId: true, userId: true, currency: true } } },
  });
  const notFound = () => new CounterSaleError(404, "SALE_NOT_FOUND", "Sale not found");
  if (!sale) throw notFound();
  /** Checked under the organizer lock, so someone just removed from the team can't undo anything. */
  const authorize = async (tx: Tx) => {
    await lockOrganizerForEntitlement(tx, sale.event.organizerId);
    const access = await counterAccess(tx, sale.eventId, user);
    const own = Boolean(access?.sell) && sale.soldByUserId === user.id;
    if (!access || !(access.manage || access.seeAll || own)) throw notFound();
    if (access.manage) return;
    if (!own) throw new CounterSaleError(403, "NOT_YOUR_SALE", "Only the person who made this sale, or someone who manages payments, can undo it.");
    if (now.getTime() >= sale.createdAt.getTime() + UNDO_MINUTES * 60_000) {
      throw new CounterSaleError(403, "UNDO_TOO_LATE", `A sale can be undone for ${UNDO_MINUTES} minutes. Ask someone who manages payments to undo it now.`);
    }
  };
  /** Which tickets go back: the one asked for, or every one that still counts. */
  const affected = async (tx: Tx) => {
    const tickets = await tx.eventTicket.findMany({ where: { eventTicketOrderId: sale.orderId }, select: { id: true, status: true, seatLabel: true } });
    if (ticketId) {
      const one = tickets.find((ticket) => ticket.id === ticketId);
      if (!one) throw new CounterSaleError(404, "TICKET_NOT_FOUND", "That ticket is not part of this sale.");
      if (one.status === "USED") throw new CounterSaleError(409, "TICKET_USED", "This person is already inside, so the ticket can't be undone.");
      if (one.status !== "ACTIVE") throw new CounterSaleError(409, "ALREADY_UNDONE", "This ticket was already undone.");
      return [one];
    }
    if (tickets.some((ticket) => ticket.status === "USED")) throw new CounterSaleError(409, "TICKET_USED", "Someone in this sale is already inside. Undo the other tickets one by one.");
    const live = tickets.filter((ticket) => ticket.status === "ACTIVE");
    if (live.length === 0) throw new CounterSaleError(409, "ALREADY_UNDONE", "This sale was already undone.");
    return live;
  };

  let gone: Array<{ id: string; seatLabel: string | null }> = [];
  let returned = 0;
  if (sale.kind === "SALE") {
    const { refund } = await requestRefund({
      paymentId: sale.order.paymentId,
      ...(ticketId ? { eventTicketId: ticketId } : {}),
      reason: "ADMINISTRATIVE",
      reasonNote: "Undone at the counter",
      idempotencyKey: `counter-undo:${sale.id}:${ticketId ?? "all"}`,
      requestedByUserId: user.id,
    }, async (tx) => {
      await authorize(tx);
      gone = await affected(tx);
    });
    returned = Number(refund.amount);
  } else {
    gone = await prisma.$transaction(async (tx) => {
      await authorize(tx);
      // The door locks the payment and then the ticket; the same order here keeps the two from waiting on each other.
      await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${sale.order.paymentId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "event_tickets" WHERE "event_ticket_order_id" = ${sale.orderId} ORDER BY "id" FOR UPDATE`;
      const tickets = await affected(tx);
      const ids = tickets.map((ticket) => ticket.id);
      await tx.eventTicket.updateMany({ where: { id: { in: ids } }, data: { status: "CANCELLED", cancelledAt: now } });
      await takeBackKeptSeats(tx, sale.orderId, ids);
      const left = await tx.eventTicket.count({ where: { eventTicketOrderId: sale.orderId, status: { in: ["ACTIVE", "USED"] } } });
      if (left === 0) {
        await tx.eventTicketOrder.update({ where: { id: sale.orderId }, data: { status: "CANCELLED" } });
        await tx.payment.update({ where: { id: sale.order.paymentId }, data: { status: "cancelled" } });
      }
      return tickets;
    });
  }

  await logAudit({ actorUserId: user.id, action: "counterSale.undone", entityType: "EventTicketOrder", entityId: sale.orderId, metadata: { eventId: sale.eventId, saleId: sale.id, kind: sale.kind, ticketIds: gone.map((ticket) => ticket.id), returned } });
  const many = gone.length > 1;
  const seats = gone.flatMap((ticket) => (ticket.seatLabel ? [ticket.seatLabel] : []));
  const key = `counter-undo:${sale.id}:${ticketId ?? "all"}`;
  await enqueueNotificationIntent({
    eventKey: key, idempotencyKey: key, eventType: "EVENT_TICKET_TAKEN_BACK", entityType: "EventTicketOrder", entityId: sale.orderId, actorUserId: user.id,
    payload: {
      userId: sale.order.userId, eventId: sale.eventId, eventTitle: sale.event.title,
      title: `Your ${many ? "tickets" : "ticket"} for ${sale.event.title} ${many ? "were" : "was"} cancelled`,
      message: `The organizer cancelled your ${many ? `${gone.length} tickets` : "ticket"} for ${sale.event.title}.${seats.length > 0 ? ` ${seats.length === 1 ? "Seat" : "Seats"}: ${seats.join("; ")}.` : ""} ` +
        `${many ? "Their QR codes no longer work" : "Its QR code no longer works"} at the door.${returned > 0 ? " The organizer returns your money, not ExhibitTix. Ask at the counter where you paid." : ""}`,
      actionUrl: `/event/${sale.eventId}`,
    },
  });
  return { returned };
}

// ---------------------------------------------------------------------------
// The counter book
// ---------------------------------------------------------------------------

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);
export const COUNTER_BOOK_PAGE = 25;

/** The sales of an event this person may see, newest first, with what was taken in each way and by each seller. */
export async function counterBook(user: User, query: { eventId: string; page: number; q: string; day: string | null }) {
  const access = await counterAccess(prisma, query.eventId, user);
  if (!access) return null;
  const event = await prisma.event.findUniqueOrThrow({ where: { id: query.eventId }, select: { timezone: true } });
  const pattern = `%${escapeLike(query.q)}%`;
  const range = query.day ? localDayRange(query.day, event.timezone) : null;
  const day = range ? Prisma.sql`AND s."createdAt" >= ${range.from} AND s."createdAt" < ${range.to}` : Prisma.empty;
  const visible = Prisma.sql`s."eventId" = ${query.eventId} ${access.seeAll ? Prisma.empty : Prisma.sql`AND s."soldByUserId" = ${user.id}`} ${day}`;
  const search = query.q ? Prisma.sql`AND (
      upper(left(s."orderId", 8)) = upper(${query.q}) OR s."reference" ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM "event_tickets" t WHERE t."event_ticket_order_id" = s."orderId"
                  AND (t."attendee_name" ILIKE ${pattern} OR t."attendee_email" ILIKE ${pattern} OR t."attendee_phone" ILIKE ${pattern} OR t."ticket_code" ILIKE ${pattern} OR t."seat_label" ILIKE ${pattern})))` : Prisma.empty;
  const live = Prisma.sql`(SELECT COUNT(*) FROM "event_tickets" t WHERE t."event_ticket_order_id" = s."orderId" AND t."status" IN ('ACTIVE', 'USED'))`;

  const [rows, count, groups] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string; kind: EventCounterSaleKind; method: EventCounterPaymentMethod | null; guestReason: EventGuestReason | null; createdAt: Date; orderId: string; currency: string; total: Prisma.Decimal; returned: Prisma.Decimal; quantity: number; live: bigint; soldBy: string | null; attendeeName: string; seats: string | null; types: string | null }>>`
      SELECT s."id", s."kind"::text AS "kind", s."method"::text AS "method", s."guestReason"::text AS "guestReason", s."createdAt", s."orderId", o."currency",
             o."totalAmount" AS "total", p."refundedAmount" AS "returned", o."quantity", ${live} AS "live",
             COALESCE(NULLIF(u."fullName", ''), u."email") AS "soldBy",
             (SELECT t."attendee_name" FROM "event_tickets" t WHERE t."event_ticket_order_id" = s."orderId" ORDER BY t."id" LIMIT 1) AS "attendeeName",
             (SELECT string_agg(t."seat_label", '; ' ORDER BY t."seat_label") FROM "event_tickets" t WHERE t."event_ticket_order_id" = s."orderId") AS "seats",
             (SELECT string_agg(tt."name" || ' × ' || r."quantity", ', ' ORDER BY tt."sortOrder", tt."name") FROM "event_ticket_reservations" r JOIN "event_ticket_types" tt ON tt."id" = r."eventTicketTypeId" WHERE r."orderId" = s."orderId") AS "types"
        FROM "event_counter_sales" s
        JOIN "event_ticket_orders" o ON o."id" = s."orderId"
        JOIN "payments" p ON p."id" = o."paymentId"
        LEFT JOIN "users" u ON u."id" = s."soldByUserId"
       WHERE ${visible} ${search}
       ORDER BY s."createdAt" DESC, s."id" DESC
       LIMIT ${COUNTER_BOOK_PAGE} OFFSET ${(query.page - 1) * COUNTER_BOOK_PAGE}`,
    prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS "count" FROM "event_counter_sales" s WHERE ${visible} ${search}`,
    // The totals are of the whole book (and day), whatever is typed in the search box.
    prisma.$queryRaw<Array<{ sellerId: string | null; seller: string | null; kind: EventCounterSaleKind; method: EventCounterPaymentMethod | null; currency: string; tickets: Prisma.Decimal; taken: Prisma.Decimal; returned: Prisma.Decimal }>>`
      SELECT s."soldByUserId" AS "sellerId", COALESCE(NULLIF(u."fullName", ''), u."email") AS "seller", s."kind"::text AS "kind", s."method"::text AS "method", o."currency",
             SUM(${live}) AS "tickets", SUM(p."amount") AS "taken", SUM(p."refundedAmount") AS "returned"
        FROM "event_counter_sales" s
        JOIN "event_ticket_orders" o ON o."id" = s."orderId"
        JOIN "payments" p ON p."id" = o."paymentId"
        LEFT JOIN "users" u ON u."id" = s."soldByUserId"
       WHERE ${visible}
       GROUP BY 1, 2, 3, 4, 5
       ORDER BY 2 NULLS LAST, 3, 4`,
  ]);
  return {
    seeAll: access.seeAll,
    page: query.page,
    pageSize: COUNTER_BOOK_PAGE,
    total: Number(count[0]?.count ?? 0),
    sales: rows.map((row) => ({
      ...row, orderRef: row.orderId.slice(0, 8).toUpperCase(), orderId: undefined, total: Number(row.total), returned: Number(row.returned), live: Number(row.live),
    })),
    totals: groups.map((group) => ({ ...group, tickets: Number(group.tickets), taken: Number(group.taken), returned: Number(group.returned) })),
  };
}
