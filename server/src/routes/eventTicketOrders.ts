import { CheckoutAnswerError, cleanAnswers, listCheckoutQuestions, submittedAnswersSchema } from "../lib/eventCheckoutQuestions";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { buyerOrder, buyerPayment } from "../lib/buyerPayment";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { calculatePricing } from "../lib/pricingEngine";
import { getPaymentProvider } from "../lib/payments";
import { getProviderForPayment, PaymentAccountError, resolveCheckoutAccount } from "../lib/paymentAccounts";
import { pricingBreakdownToPaymentData, applyPaymentOutcome, FREE_PAYMENT_PROVIDER } from "../lib/paymentService";
import { logAudit } from "../lib/audit";
import { eventTicketOrderRateLimit, eventTicketReservationRateLimit } from "../middleware/rateLimit";
import { countSeatsOfType, holdSeats, SEAT_ERRORS } from "../lib/eventSeats";
import { HoldStockError, RESERVATION_TTL_MINUTES, TICKET_HOLD_ERRORS, assertStockAndAttendeeLimit, assertTicketTypeSellable, heldVisitDate, sameVisitDate, loadTicketTypeForHold } from "../lib/eventTicketHolds";
import { randomUUID } from "node:crypto";
import { DIRECT_PAYMENT_PROVIDER, DIRECT_PAYMENT_CONFIRM_HOURS, DIRECT_PAYMENT_SUBMIT_MINUTES, directCheckoutView, directPaymentNote, directProviderOrderId, directProviderPaymentId, findEnabledDirectSettings, isDirectPayment, utrSchema } from "../lib/directPayments";
import { PROMO_MESSAGES, PromoCodeError, normalizePromoCode } from "../lib/promoCodes";
import { discountOrderData, invoiceDiscountLabel, resolveTicketDiscount } from "../lib/groupDiscounts";
import { cleanSourceTag } from "../lib/trafficSource";
import { buildTicketInvoice } from "../lib/ticketInvoice";
import { lockOrganizerForEntitlement, assertCanReserveExhibitionEventTicket, assertWithinEventAttendeeLimit, EntitlementError, sendEntitlementError, logEntitlementBlocked } from "../lib/entitlementService";

/** Provider recorded on a ₹0 payment: no gateway is involved. Refunds and event cancellation already skip it. */
import { ownOrders } from "../lib/unprovenEmail";
import { assertTicketTurn, SaleLineError, takeTicketTurn } from "../lib/saleLine";
import { keepGroupForOrder, keepGroupsOfReservations, openGroupId } from "../lib/seatGroups";

const router = Router();
router.use(requireAuth);

type OrderForReplay = Prisma.EventTicketOrderGetPayload<{ include: { payment: true; reservations: true } }>;

/** The response to a repeated request (same Idempotency-Key) that already created this order. */
async function orderReplayResponse(existing: OrderForReplay): Promise<{ status: number; body: unknown }> {
  // A failed or cancelled order is terminal for this reservation. Never
  // replay it as a successful response with a null checkout: clients must
  // create a fresh reservation before another payment attempt.
  if (
    existing.status === "FAILED" ||
    existing.status === "CANCELLED" ||
    existing.status === "REFUNDED" ||
    existing.payment?.status === "failed" ||
    existing.payment?.status === "cancelled" ||
    existing.payment?.status === "refunded" ||
    existing.payment?.status === "partially_refunded"
  ) {
    return { status: 409, body: {
      error: {
        code: "EVENT_TICKET_ORDER_NOT_RETRYABLE",
        message: "This payment attempt is no longer active. Start a new reservation to try again.",
      },
    } };
  }

  // A pending order's checkout is only valid while its inventory hold is.
  // Once the reservation has expired (or been released), a payment would be
  // captured and then automatically refunded by payment finalization. Do not
  // hand out live checkout details for it; the client must start a new
  // reservation. Expiry is a time check as well as a status check because the
  // sweeper may not have marked an elapsed reservation EXPIRED yet.
  if (
    existing.status === "PAYMENT_PENDING" &&
    existing.reservations.some((reservation) => reservation.status !== "ACTIVE" || reservation.expiresAt <= new Date())
  ) {
    return { status: 409, body: {
      error: {
        code: "EVENT_TICKET_ORDER_NOT_RETRYABLE",
        message: "This reservation has expired. Start a new reservation to try again.",
      },
    } };
  }

  // The order is committed before the provider creates checkout. During that
  // short window, ask the client to retry rather than returning incomplete
  // checkout details as if the replay had succeeded.
  if (existing.status === "PAYMENT_PENDING" && !existing.payment?.providerOrderId) {
    return { status: 409, body: {
      error: "Order checkout is still being initialized; retry shortly",
    } };
  }

  let checkout: {
    providerOrderId: string;
    publicKey: string | null;
    amount: number;
    currency: string;
    provider: string;
  } | null = null;
  if (existing.status === "PAYMENT_PENDING" && existing.payment && isDirectPayment(existing.payment)) {
    // Paid straight to the organizer: show the same UPI details again, whether or not a reference was entered yet.
    const event = await prisma.event.findUnique({ where: { id: existing.eventId }, select: { organizerId: true } });
    const settings = event ? await prisma.organizerDirectPaymentSettings.findUnique({ where: { organizerId: event.organizerId } }) : null;
    if (settings) {
      checkout = await directCheckoutView({ settings, paymentId: existing.payment.id, amount: Number(existing.totalAmount), currency: existing.currency, note: directPaymentNote(existing.id) });
    }
  } else if (existing.status === "PAYMENT_PENDING" && existing.payment?.providerOrderId) {
    const provider = await getProviderForPayment(existing.payment);
    checkout = {
      providerOrderId: existing.payment.providerOrderId,
      publicKey: provider.publicKey,
      amount: Number(existing.totalAmount),
      currency: existing.currency,
      provider: provider.name,
    };
  }

  return { status: 200, body: {
    order: buyerOrder(existing),
    payment: buyerPayment(existing.payment),
    checkout,
    replayed: true,
  } };
}

const CHECKOUT_INITIALIZATION_FAILED = {
  error: {
    code: "EVENT_TICKET_CHECKOUT_INITIALIZATION_FAILED",
    message: "Payment checkout could not be initialized. Your reservation has been released; please retry.",
  },
};

/**
 * The gateway order could not be created. Fail the order and release all of
 * its holds atomically. Returns false when the payment already moved on.
 */
async function failCheckoutInitialization(paymentId: string, error: unknown): Promise<boolean> {
  const providerError = error as { statusCode?: unknown; error?: { code?: unknown; description?: unknown } } | null;
  console.error(JSON.stringify({
    event: "event_ticket_checkout_init_failed",
    paymentId,
    provider: error instanceof Error ? error.name : "unknown",
    statusCode: typeof providerError?.statusCode === "number" ? providerError.statusCode : null,
    providerCode: typeof providerError?.error?.code === "string" ? providerError.error.code : null,
    providerDescription: typeof providerError?.error?.description === "string" ? providerError.error.description.slice(0, 200) : null,
    message: error instanceof Error ? error.message.slice(0, 200) : null,
  }));
  // Snapshot the narrowed value before entering the async transaction callback;
  // TypeScript cannot preserve narrowing of the mutable outer variable there.
  const failedPaymentId = paymentId;
  // A provider-order initialization failure is a terminal checkout
  // attempt. Lock the payment first (the same order used by webhook
  // finalization), then fail the order and release its reservation
  // atomically. A late provider capture will follow the existing
  // cancelled-reservation compensation/refund path.
  const failedCheckout = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${failedPaymentId} FOR UPDATE`;
    const payment = await tx.payment.findUnique({ where: { id: failedPaymentId }, select: { status: true } });
    if (!payment || payment.status !== "created") return false;

    const order = await tx.eventTicketOrder.findFirst({
      where: { paymentId: failedPaymentId, status: "PAYMENT_PENDING" },
      select: { id: true },
    });
    if (!order) return false;

    const failedPayment = await tx.payment.updateMany({
      where: { id: failedPaymentId, status: "created" },
      data: { status: "failed", failureReason: "Payment order creation failed" },
    });
    if (failedPayment.count !== 1) return false;

    const failedOrder = await tx.eventTicketOrder.updateMany({
      where: { id: order.id, status: "PAYMENT_PENDING" },
      data: { status: "FAILED" },
    });
    if (failedOrder.count !== 1) throw new Error("EVENT_TICKET_ORDER_FAILURE_TRANSITION_CONFLICT");

    await tx.eventTicketReservation.updateMany({
      where: { orderId: order.id, status: "ACTIVE" },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    return true;
  });

  return failedCheckout;
}

const createSchema = z.object({
  reservationId: z.string().uuid(),
  /** An organizer promo code; checked and priced on the server under the Event lock. */
  promoCode: z.string().trim().max(40).optional(),
});

router.post("/", eventTicketOrderRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const idempotencyKey = req.header("Idempotency-Key")?.trim().slice(0, 200) || null;

  const replayExistingOrder = async (): Promise<boolean> => {
    if (!idempotencyKey) return false;
    const existing = await prisma.eventTicketOrder.findFirst({
      where: { userId: req.user!.id, idempotencyKey },
      include: { payment: true, reservations: true, promoCode: { select: { code: true } } },
    });
    if (!existing) return false;

    // An idempotency key identifies one request payload. Never let a retry
    // silently return an order for a different reservation.
    if (!existing.reservations.some((reservation) => reservation.id === parsed.data.reservationId)) {
      res.status(409).json({
        error: "Idempotency key has already been used for a different reservation",
      });
      return true;
    }
    if (!promoMatches(existing, parsed.data.promoCode)) {
      res.status(409).json({ error: "Idempotency key has already been used with a different promo code" });
      return true;
    }

    const replay = await orderReplayResponse(existing);
    res.status(replay.status).json(replay.body);
    return true;
  };

  if (await replayExistingOrder()) return;

  const reservation = await prisma.eventTicketReservation.findFirst({ where: { id: parsed.data.reservationId, userId: req.user!.id }, include: { event: { include: { exhibition: true, moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } } } }, eventTicketType: true } });
  if (!reservation) return res.status(404).json({ error: "Reservation not found" });
  if (reservation.event.moduleEnablements.length === 0) return res.status(409).json({ error: "Ticketing module is not enabled for this event" });

  // The organizer's own connected account collects the money. Resolved before
  // any lock is taken; a free order never reaches a gateway and needs none.
  let checkoutAccount: Awaited<ReturnType<typeof resolveCheckoutAccount>>;
  try {
    checkoutAccount = Number(reservation.unitPrice) * reservation.quantity > 0
      ? await resolveCheckoutAccount(reservation.event.organizerId)
      : { provider: getPaymentProvider(), paymentAccountId: null, collectedForOrganizerId: null };
  } catch (error) {
    if (error instanceof PaymentAccountError) return res.status(409).json({ error: error.message, code: error.code });
    throw error;
  }

  let paymentId: string | null = null;
  try {
    const created = await prisma.$transaction(async (tx) => {
      // Serialize checkout with Event status/archive/visibility and module
      // changes. Use Event -> reservation lock order for every order attempt.
      const eventLocked = await tx.$queryRaw<{ id: string }[]>`SELECT /* event-ticket-order */ "id" FROM "events" WHERE "id" = ${reservation.eventId} FOR UPDATE`;
      if (eventLocked.length === 0) throw new Error("EVENT_UNAVAILABLE");

      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "event_ticket_reservations" WHERE "id" = ${reservation.id} FOR UPDATE`;
      if (locked.length === 0) throw new Error("RESERVATION_NOT_FOUND");
      const current = await tx.eventTicketReservation.findUnique({ where: { id: reservation.id }, include: { event: { include: { exhibition: true, moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } } } }, eventTicketType: true, order: true } });
      if (!current || current.userId !== req.user!.id) throw new Error("RESERVATION_NOT_FOUND");
      if (current.order) throw new Error("ORDER_EXISTS");
      if (current.status !== "ACTIVE" || current.expiresAt <= new Date()) throw new Error("RESERVATION_EXPIRED");
      if (current.event.moduleEnablements.length === 0) throw new Error("TICKETING_DISABLED");
      if (current.eventTicketType.eventId !== current.eventId) throw new Error("EVENT_UNAVAILABLE");
      if (current.event.status !== "PUBLISHED" || current.event.visibility !== "public" || current.event.archivedAt) throw new Error("EVENT_UNAVAILABLE");

      const linkedExhibition = current.event.exhibition;
      if (current.event.eventType === "EXHIBITION" && !linkedExhibition) throw new Error("EVENT_UNAVAILABLE");
      if (linkedExhibition) {
        const legacyTicketTypeId = current.eventTicketType.legacyTicketTypeId;
        const legacyTicketType = legacyTicketTypeId
          ? await tx.ticketType.findUnique({
              where: { id: legacyTicketTypeId },
              select: { exhibitionId: true },
            })
          : null;
        const linkedCheckoutAllowed =
          current.event.eventType === "EXHIBITION" &&
          linkedExhibition.eventId === current.event.id &&
          linkedExhibition.status === "live" &&
          linkedExhibition.visibility === "public" &&
          legacyTicketType?.exhibitionId === linkedExhibition.id;
        if (!linkedCheckoutAllowed) throw new Error("EVENT_UNAVAILABLE");

        // Revalidate the date under the Event lock. An older reservation may
        // predate the visit-date requirement, or the organizer may have changed
        // the Exhibition schedule after the hold was created.
        // A hold without a day is an all-days ticket.
        if (!current.visitDate && !current.eventTicketType.allDays) throw new Error("VISIT_DATE_REQUIRED");
        const visitDate = current.visitDate?.toISOString().slice(0, 10);
        const startDate = current.event.startDate?.toISOString().slice(0, 10);
        const endDate = current.event.endDate?.toISOString().slice(0, 10);
        if (visitDate && ((startDate && visitDate < startDate) || (endDate && visitDate > endDate))) {
          throw new Error("VISIT_DATE_OUT_OF_RANGE");
        }
      }

      const subtotal = Number(current.unitPrice) * current.quantity;
      // Registration tickets take a promo code too; it is checked here under the Event lock.
      // A group discount for several tickets applies here too; it never combines with a code.
      const discount = await resolveTicketDiscount(tx, { eventId: current.eventId, userId: current.userId, quantity: current.quantity, subtotal, promoCode: parsed.data.promoCode, now: new Date() });
      const breakdown = await calculatePricing(subtotal, { processingFeePaidBy: current.event.ticketProcessingFeePaidBy, discountAmount: discount.discountAmount }, tx);
      const isFree = breakdown.totalAmount === 0;
      const payment = await tx.payment.create({ data: { ...pricingBreakdownToPaymentData(breakdown), currency: current.currency, provider: isFree ? FREE_PAYMENT_PROVIDER : checkoutAccount.provider.name, paymentAccountId: isFree ? null : checkoutAccount.paymentAccountId, collectedForOrganizerId: isFree ? null : checkoutAccount.collectedForOrganizerId, status: "created" } });
      paymentId = payment.id;
      const order = await tx.eventTicketOrder.create({
        data: { eventId: current.eventId, userId: current.userId, paymentId: payment.id, quantity: current.quantity, unitPrice: current.unitPrice, subtotal, totalAmount: breakdown.totalAmount, currency: current.currency, status: "PAYMENT_PENDING", idempotencyKey, ...discountOrderData(discount), discountAmount: breakdown.discountAmount },
        include: { payment: true },
      });
      // The order covers this one reservation through reservation.orderId, like a multi-type order.
      await tx.eventTicketReservation.update({ where: { id: current.id }, data: { orderId: order.id } });
      return { order, payment, breakdown };
    });

    if (created.breakdown.totalAmount === 0) {
      const result = await applyPaymentOutcome(created.payment.id, "paid", { providerPaymentId: `free_${created.payment.id}` });
      const payment = result.payment ?? created.payment;
      await logAudit({ actorUserId: req.user!.id, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { eventId: created.order.eventId, reservationId: parsed.data.reservationId, paymentId: payment.id, totalAmount: 0 } });
      return res.status(201).json({ order: buyerOrder({ ...created.order, status: "PAID" }), payment: buyerPayment(payment), checkout: null });
    }

    const provider = checkoutAccount.provider;
    const gatewayOrder = await provider.createOrder({ amount: created.breakdown.totalAmount, currency: created.order.currency, receipt: created.payment.id, notes: { eventId: created.order.eventId, reservationId: reservation.id, eventTicketOrderId: created.order.id, userId: req.user!.id } });
    const payment = await prisma.payment.update({ where: { id: created.payment.id }, data: { providerOrderId: gatewayOrder.providerOrderId, metadata: gatewayOrder.raw as Prisma.InputJsonValue } });
    await logAudit({ actorUserId: req.user!.id, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { eventId: created.order.eventId, reservationId: parsed.data.reservationId, paymentId: payment.id, totalAmount: created.order.totalAmount } });
    return res.status(201).json({ order: buyerOrder(created.order), payment: buyerPayment(payment), checkout: { providerOrderId: gatewayOrder.providerOrderId, publicKey: provider.publicKey, amount: created.breakdown.totalAmount, currency: created.order.currency, provider: provider.name } });
  } catch (error) {
    if (error instanceof PromoCodeError) {
      return res.status(409).json({ error: { code: error.code, message: PROMO_MESSAGES[error.code] } });
    }
    if (paymentId && await failCheckoutInitialization(paymentId, error)) {
      return res.status(502).json(CHECKOUT_INITIALIZATION_FAILED);
    }
    const code = error instanceof Error ? error.message : "UNKNOWN";
    const isUniqueConflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
    // A concurrent request can miss the initial lookup, then lose the
    // reservation lock or unique idempotency constraint to the first request.
    // Resolve that race to the same replay response instead of a generic error.
    if ((code === "ORDER_EXISTS" || isUniqueConflict) && await replayExistingOrder()) return;
    const map: Record<string, [number, string]> = { TICKETING_DISABLED: [409, "Ticketing module is not enabled for this event"], RESERVATION_NOT_FOUND: [404, "Reservation not found"], ORDER_EXISTS: [409, "An order already exists for this reservation"], RESERVATION_EXPIRED: [409, "Reservation has expired"], EVENT_UNAVAILABLE: [409, "Event is no longer available"], VISIT_DATE_REQUIRED: [400, "Choose a visit date for this Exhibition ticket"], VISIT_DATE_OUT_OF_RANGE: [400, "Visit date must fall within the Exhibition dates"] };
    if (map[code]) return res.status(map[code][0]).json({ error: map[code][1] });
    throw error;
  }
});

const visitDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Visit date must be a valid calendar date");

/** The most tickets one order can hold, across all of its ticket types. */
const MAX_TICKETS_PER_ORDER = 100;

const checkoutSchema = z.object({
  lines: z.array(z.object({
    eventTicketTypeId: z.string().uuid(),
    quantity: z.number().int().positive().max(MAX_TICKETS_PER_ORDER),
    /** The seats chosen, for a ticket type that sells by seat. Must match quantity. */
    seatIds: z.array(z.string().uuid()).max(MAX_TICKETS_PER_ORDER).optional(),
  })).min(1, "Choose at least one ticket").max(20),
  attendeeName: z.string().trim().min(1).max(200),
  attendeeEmail: z.string().trim().email(),
  attendeePhone: z.string().trim().max(20).optional(),
  visitDate: visitDateSchema.optional(),
  /** "direct": pay the organizer's own UPI and wait for the organizer to confirm. Default: the payment gateway. */
  paymentMethod: z.enum(["gateway", "direct"]).optional(),
  /** An organizer promo code for this event. Checked and priced on the server. */
  promoCode: z.string().trim().max(40).optional(),
  /** Answers to the organizer's checkout questions; checked against the live questions on the server. */
  answers: submittedAnswersSchema.optional(),
  /** Where the buyer came from; cleaned on the server and never trusted for anything but reporting. */
  source: z.string().max(100).optional(),
  campaign: z.string().max(100).optional(),
  /** The link of a group of friends: the seats kept for it can be bought with it. */
  groupToken: z.string().max(100).optional(),
})
  .refine((body) => new Set(body.lines.map((line) => line.eventTicketTypeId)).size === body.lines.length, "Each ticket type can appear only once in an order")
  .refine((body) => body.lines.reduce((sum, line) => sum + line.quantity, 0) <= MAX_TICKETS_PER_ORDER, `An order can hold at most ${MAX_TICKETS_PER_ORDER} tickets`);

type CheckoutRequest = z.infer<typeof checkoutSchema>;

/** Whether an order created earlier with this Idempotency-Key was for exactly this request. */
/**
 * Does a stored order carry the promo code this request asked for? When a group discount beat the code, the order
 * keeps no code (it was not used), so any code on the retry matches.
 */
function promoMatches(order: { promoCode?: { code: string } | null; groupDiscountMinQuantity?: number | null }, requested: string | null | undefined): boolean {
  if (order.groupDiscountMinQuantity != null) return true;
  return (order.promoCode?.code ?? null) === (requested ? normalizePromoCode(requested) : null);
}

function checkoutMatchesRequest(order: { promoCode?: { code: string } | null; groupDiscountMinQuantity?: number | null; reservations: Array<{ id?: string; seats?: Array<{ id: string }>; eventTicketTypeId: string; quantity: number; attendeeName: string; attendeeEmail: string; attendeePhone: string | null; visitDate: Date | null; eventTicketType: { allDays: boolean } }> }, request: CheckoutRequest) {
  if (order.reservations.length !== request.lines.length) return false;
  if (!promoMatches(order, request.promoCode)) return false;
  return request.lines.every((line) => order.reservations.some((reservation) =>
    reservation.eventTicketTypeId === line.eventTicketTypeId &&
    reservation.quantity === line.quantity &&
    [...(reservation.seats ?? []).map((seat) => seat.id)].sort().join(",") === [...(line.seatIds ?? [])].sort().join(",") &&
    reservation.attendeeName === request.attendeeName &&
    reservation.attendeeEmail === request.attendeeEmail.trim().toLowerCase() &&
    reservation.attendeePhone === (request.attendeePhone?.trim() || null) &&
    sameVisitDate(reservation, request.visitDate)
  ));
}

/**
 * One-step checkout for one or more ticket types of one event: holds every
 * line and creates the order and its payment in one transaction. All or
 * nothing: if any line cannot be held, nothing is held.
 */
router.post("/checkout", eventTicketReservationRateLimit, eventTicketOrderRateLimit, async (req, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const request = parsed.data;
  const userId = req.user!.id;
  const idempotencyKey = req.header("Idempotency-Key")?.trim().slice(0, 200) || null;

  const replayExistingCheckout = async (): Promise<boolean> => {
    if (!idempotencyKey) return false;
    const existing = await prisma.eventTicketOrder.findFirst({
      where: { userId, idempotencyKey },
      include: { payment: true, promoCode: { select: { code: true } }, reservations: { include: { eventTicketType: true, seats: { select: { id: true } } }, orderBy: { id: "asc" } } },
    });
    if (!existing) return false;
    if (!checkoutMatchesRequest(existing, request)) {
      res.status(409).json({ error: "Idempotency key has already been used for a different order" });
      return true;
    }
    const replay = await orderReplayResponse(existing);
    res.status(replay.status).json(replay.body);
    return true;
  };
  if (await replayExistingCheckout()) return;

  // Lock in id order everywhere (here and in payment confirmation) so two baskets can never deadlock.
  const lines = [...request.lines].sort((a, b) => (a.eventTicketTypeId < b.eventTicketTypeId ? -1 : a.eventTicketTypeId > b.eventTicketTypeId ? 1 : 0));
  const typeIds = lines.map((line) => line.eventTicketTypeId);
  const snapshot = await prisma.eventTicketType.findMany({
    where: { id: { in: typeIds } },
    select: { id: true, eventId: true, price: true, event: { select: { organizerId: true, exhibition: { select: { id: true } } } } },
  });
  if (snapshot.length !== lines.length) return res.status(404).json({ error: TICKET_HOLD_ERRORS.TICKET_NOT_FOUND.message });
  const eventId = snapshot[0].eventId;
  if (snapshot.some((type) => type.eventId !== eventId)) return res.status(400).json({ error: "All tickets in one order must be for the same event" });
  // Seats kept for a group of friends were taken in the starter's turn, so their friends don't line up for them.
  if (!request.groupToken) {
    try {
      await assertTicketTurn(eventId, userId);
    } catch (error) {
      if (error instanceof SaleLineError) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
      throw error;
    }
  }
  const organizerId = snapshot[0].event.organizerId;
  // An Exhibition's tickets count against the organizer's plan, as in the two-step reservation flow.
  const planLimitOrganizer = snapshot[0].event.exhibition ? organizerId : null;
  const quantityByType = new Map(lines.map((line) => [line.eventTicketTypeId, line.quantity]));
  const estimatedSubtotal = snapshot.reduce((sum, type) => sum + Number(type.price) * (quantityByType.get(type.id) ?? 0), 0);

  // A free order never reaches a gateway and needs none. Paying the organizer
  // directly needs their UPI details switched on; otherwise the organizer's own
  // connected account collects the money. Resolved before any lock is taken.
  const direct = estimatedSubtotal > 0 && request.paymentMethod === "direct";
  const directSettings = direct ? await findEnabledDirectSettings(organizerId) : null;
  if (direct && !directSettings) {
    return res.status(409).json({ error: "This organizer does not take direct UPI payments. Choose another way to pay.", code: "DIRECT_PAYMENT_NOT_AVAILABLE" });
  }
  let checkoutAccount: { providerName: string; paymentAccountId: string | null; collectedForOrganizerId: string | null; provider: Awaited<ReturnType<typeof resolveCheckoutAccount>>["provider"] | null };
  try {
    if (direct) {
      checkoutAccount = { providerName: DIRECT_PAYMENT_PROVIDER, paymentAccountId: null, collectedForOrganizerId: null, provider: null };
    } else {
      const resolved = estimatedSubtotal > 0 ? await resolveCheckoutAccount(organizerId) : { provider: getPaymentProvider(), paymentAccountId: null, collectedForOrganizerId: null };
      checkoutAccount = { providerName: resolved.provider.name, paymentAccountId: resolved.paymentAccountId, collectedForOrganizerId: resolved.collectedForOrganizerId, provider: resolved.provider };
    }
  } catch (error) {
    if (error instanceof PaymentAccountError) return res.status(409).json({ error: error.message, code: error.code });
    throw error;
  }

  let paymentId: string | null = null;
  try {
    const created = await prisma.$transaction(async (tx) => {
      // Lock order: organizer (plan limit), Event, then ticket types in id order.
      if (planLimitOrganizer) await lockOrganizerForEntitlement(tx, planLimitOrganizer);
      const eventLocked = await tx.$queryRaw<{ id: string }[]>`SELECT /* event-ticket-checkout */ "id" FROM "events" WHERE "id" = ${eventId} FOR UPDATE`;
      if (eventLocked.length === 0) throw new Error("TICKET_NOT_AVAILABLE");
      const lockedTypes = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "event_ticket_types" WHERE "id" IN (${Prisma.join(typeIds)}) AND "eventId" = ${eventId} ORDER BY "id" FOR UPDATE`;
      if (lockedTypes.length !== typeIds.length) throw new Error("TICKET_NOT_FOUND");

      const now = new Date();
      const groupId = await openGroupId(tx, eventId, request.groupToken, now);
      if (!groupId) await takeTicketTurn(tx, eventId, userId, now);
      const tickets = [];
      for (const line of lines) {
        const ticket = await loadTicketTypeForHold(tx, line.eventTicketTypeId, eventId, now);
        assertTicketTypeSellable(ticket, { quantity: line.quantity, visitDate: request.visitDate }, now);
        // A ticket type with seats is bought by choosing exactly that many seats; one without seats takes none.
        const seatCount = await countSeatsOfType(tx, line.eventTicketTypeId);
        if (seatCount > 0 && (line.seatIds?.length ?? 0) !== line.quantity) throw new Error("SEATS_REQUIRED");
        if (seatCount === 0 && (line.seatIds?.length ?? 0) > 0) throw new Error("SEATS_NOT_ALLOWED");
        tickets.push({ ticket, quantity: line.quantity, seatIds: line.seatIds ?? [] });
      }
      if (new Set(tickets.map(({ ticket }) => ticket.currency)).size > 1) throw new Error("MIXED_CURRENCY");
      // The organizer's extra questions, checked before anything is held or charged.
      const checkoutAnswers = cleanAnswers(await listCheckoutQuestions(tx, eventId), request.answers);
      // One purchase counts once against the plan's visitor limit, however many types it covers.
      if (planLimitOrganizer && tickets.some(({ ticket }) => ticket.event.exhibition)) await assertCanReserveExhibitionEventTicket(tx, planLimitOrganizer, now);
      // The plan's cap on attendees for one event, for every kind of event (checked under the Event lock).
      await assertWithinEventAttendeeLimit(tx, organizerId, eventId, tickets.reduce((sum, { quantity }) => sum + quantity, 0), now);
      for (const { ticket, quantity } of tickets) {
        await assertStockAndAttendeeLimit(tx, ticket, userId, quantity, now, groupId);
      }

      const subtotal = tickets.reduce((sum, { ticket, quantity }) => sum + Number(ticket.price) * quantity, 0);
      // The gateway account was chosen from the prices seen before the lock.
      if ((subtotal > 0) !== (estimatedSubtotal > 0)) throw new Error("PRICE_CHANGED");
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId }, select: { ticketProcessingFeePaidBy: true } });
      const currency = tickets[0].ticket.currency;
      // A promo code is checked under the Event lock, so the last redemption goes to one buyer only.
      // A group discount for several tickets is checked here too; the buyer gets the larger of the two, never both.
      const totalQuantity = tickets.reduce((sum, { quantity }) => sum + quantity, 0);
      const discount = await resolveTicketDiscount(tx, { eventId, userId, quantity: totalQuantity, subtotal, promoCode: request.promoCode, now });
      // No gateway takes a fee on money paid straight to the organizer.
      const breakdown = await calculatePricing(subtotal, { processingFeePaidBy: event.ticketProcessingFeePaidBy, noProcessingFee: direct, discountAmount: discount.discountAmount }, tx);
      // A code that takes the whole price off makes a free order: no gateway, no UPI step.
      // Free from the start or made free by a code: either way nothing is charged and no gateway is involved.
      const isFree = breakdown.totalAmount === 0;
      const newPaymentId = randomUUID();
      const payment = await tx.payment.create({ data: {
        ...pricingBreakdownToPaymentData(breakdown),
        id: newPaymentId,
        currency,
        provider: isFree ? FREE_PAYMENT_PROVIDER : checkoutAccount.providerName,
        paymentAccountId: isFree ? null : checkoutAccount.paymentAccountId,
        collectedForOrganizerId: isFree ? null : checkoutAccount.collectedForOrganizerId,
        status: "created",
        ...(direct && !isFree ? { providerOrderId: directProviderOrderId(newPaymentId) } : {}),
      } });
      paymentId = payment.id;
      const order = await tx.eventTicketOrder.create({
        data: {
          eventId,
          userId,
          paymentId: payment.id,
          quantity: totalQuantity,
          // A mixed order has no single unit price; each reservation keeps its own.
          unitPrice: tickets.length === 1 ? tickets[0].ticket.price : null,
          subtotal,
          totalAmount: breakdown.totalAmount,
          ...discountOrderData(discount),
          discountAmount: breakdown.discountAmount,
          currency,
          status: "PAYMENT_PENDING",
          idempotencyKey,
          source: cleanSourceTag(request.source),
          campaign: cleanSourceTag(request.campaign),
        },
      });
      if (checkoutAnswers.length > 0) {
        await tx.eventCheckoutAnswer.createMany({ data: checkoutAnswers.map((answer) => ({ orderId: order.id, ...answer })) });
      }
      // Every hold of the order shares one timer. Paying in a UPI app and copying the reference takes a little longer.
      const expiresAt = new Date(now.getTime() + (direct && !isFree ? DIRECT_PAYMENT_SUBMIT_MINUTES : RESERVATION_TTL_MINUTES) * 60_000);
      for (const { ticket, quantity, seatIds } of tickets) {
        const created = await tx.eventTicketReservation.create({
          data: {
            eventTicketTypeId: ticket.id,
            eventId,
            userId,
            orderId: order.id,
            attendeeName: request.attendeeName,
            attendeeEmail: request.attendeeEmail.trim().toLowerCase(),
            attendeePhone: request.attendeePhone?.trim() || null,
            quantity,
            visitDate: heldVisitDate(ticket, request.visitDate),
            unitPrice: ticket.price,
            currency: ticket.currency,
            status: "ACTIVE",
            expiresAt,
          },
        });
        if (seatIds.length > 0) await holdSeats(tx, { eventId, ticketTypeId: ticket.id, seatIds, reservationId: created.id, userId, now, maxHeldPerUser: ticket.maxPerOrder, groupId });
      }
      // A minute longer than the order, so the seat goes back to the friends when the payment is not finished.
      if (groupId) await keepGroupForOrder(tx, groupId, new Date(expiresAt.getTime() + 60_000));
      const fullOrder = await tx.eventTicketOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { payment: true, reservations: { include: { eventTicketType: true }, orderBy: { id: "asc" } } },
      });
      return { order: fullOrder, payment, breakdown, expiresAt, promoCode: discount.promo?.code ?? null, groupDiscount: discount.group };
    });

    const auditMetadata = {
      eventId,
      promoCode: created.promoCode,
      groupDiscount: created.groupDiscount,
      discountAmount: created.breakdown.discountAmount,
      paymentId: created.payment.id,
      lines: created.order.reservations.map((reservation) => ({ eventTicketTypeId: reservation.eventTicketTypeId, reservationId: reservation.id, quantity: reservation.quantity })),
      expiresAt: created.expiresAt,
    };
    if (created.breakdown.totalAmount === 0) {
      const result = await applyPaymentOutcome(created.payment.id, "paid", { providerPaymentId: `free_${created.payment.id}` });
      const payment = result.payment ?? created.payment;
      await logAudit({ actorUserId: userId, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { ...auditMetadata, totalAmount: 0 } });
      return res.status(201).json({ order: buyerOrder({ ...created.order, status: "PAID" }), payment: buyerPayment(payment), checkout: null, expiresAt: created.expiresAt });
    }

    if (direct && directSettings) {
      await logAudit({ actorUserId: userId, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { ...auditMetadata, totalAmount: created.order.totalAmount, paymentMethod: "direct" } });
      const checkout = await directCheckoutView({ settings: directSettings, paymentId: created.payment.id, amount: created.breakdown.totalAmount, currency: created.order.currency, note: directPaymentNote(created.order.id) });
      return res.status(201).json({ order: buyerOrder(created.order), payment: buyerPayment(created.payment), checkout, expiresAt: created.expiresAt });
    }

    const provider = checkoutAccount.provider!;
    const gatewayOrder = await provider.createOrder({ amount: created.breakdown.totalAmount, currency: created.order.currency, receipt: created.payment.id, notes: { eventId, eventTicketOrderId: created.order.id, userId } });
    const payment = await prisma.payment.update({ where: { id: created.payment.id }, data: { providerOrderId: gatewayOrder.providerOrderId, metadata: gatewayOrder.raw as Prisma.InputJsonValue } });
    await logAudit({ actorUserId: userId, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { ...auditMetadata, totalAmount: created.order.totalAmount } });
    return res.status(201).json({ order: buyerOrder(created.order), payment: buyerPayment(payment), checkout: { providerOrderId: gatewayOrder.providerOrderId, publicKey: provider.publicKey, amount: created.breakdown.totalAmount, currency: created.order.currency, provider: provider.name }, expiresAt: created.expiresAt });
  } catch (error) {
    if (paymentId && await failCheckoutInitialization(paymentId, error)) {
      return res.status(502).json(CHECKOUT_INITIALIZATION_FAILED);
    }
    if (error instanceof EntitlementError) {
      await logEntitlementBlocked(organizerId, userId, error);
      return sendEntitlementError(res, error);
    }
    if (error instanceof PromoCodeError) {
      return res.status(409).json({ error: { code: error.code, message: PROMO_MESSAGES[error.code] } });
    }
    if (error instanceof SaleLineError) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
    if (error instanceof CheckoutAnswerError) {
      return res.status(400).json({ error: error.message, code: error.code });
    }
    if (error instanceof HoldStockError) {
      // Say which type is short, so the visitor can change just that line.
      return res.status(409).json({
        error: {
          code: "SOLD_OUT",
          message: error.remaining > 0
            ? `Only ${error.remaining} ${error.ticketTypeName} ticket${error.remaining === 1 ? "" : "s"} left`
            : `${error.ticketTypeName} tickets are sold out`,
          eventTicketTypeId: error.ticketTypeId,
          remaining: error.remaining,
        },
      });
    }
    const code = error instanceof Error ? error.message : "UNKNOWN";
    if (idempotencyKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && await replayExistingCheckout()) return;
    if (SEAT_ERRORS[code]) return res.status(409).json({ error: { code, message: SEAT_ERRORS[code] } });
    const errors: Record<string, { status: number; message: string }> = {
      ...TICKET_HOLD_ERRORS,
      MIXED_CURRENCY: { status: 409, message: "These tickets are priced in different currencies and must be bought separately" },
      PRICE_CHANGED: { status: 409, message: "Ticket prices changed while you were checking out. Review your order and try again." },
    };
    const mapped = errors[code];
    if (mapped) return res.status(mapped.status).json({ error: mapped.message });
    throw error;
  }
});

const quoteSchema = z.object({
  lines: checkoutSchema.shape.lines,
  promoCode: z.string().trim().max(40).optional(),
  paymentMethod: z.enum(["gateway", "direct"]).optional(),
});

/**
 * What an order would cost right now, with an optional promo code applied.
 * Nothing is held or created. The amounts come from the same server-side
 * pricing as checkout, so the visitor sees what they will be asked to pay.
 */
router.post("/checkout/quote", eventTicketOrderRateLimit, async (req, res) => {
  const parsed = quoteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { lines, promoCode, paymentMethod } = parsed.data;
  if (new Set(lines.map((line) => line.eventTicketTypeId)).size !== lines.length) return res.status(400).json({ error: "Each ticket type can appear only once in an order" });
  const types = await prisma.eventTicketType.findMany({
    where: { id: { in: lines.map((line) => line.eventTicketTypeId) } },
    select: { id: true, eventId: true, price: true, currency: true, event: { select: { ticketProcessingFeePaidBy: true } } },
  });
  if (types.length !== lines.length) return res.status(404).json({ error: TICKET_HOLD_ERRORS.TICKET_NOT_FOUND.message });
  const eventId = types[0].eventId;
  if (types.some((type) => type.eventId !== eventId)) return res.status(400).json({ error: "All tickets in one order must be for the same event" });
  const quantityById = new Map(lines.map((line) => [line.eventTicketTypeId, line.quantity]));
  const subtotal = types.reduce((sum, type) => sum + Number(type.price) * (quantityById.get(type.id) ?? 0), 0);
  const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  try {
    const discount = await resolveTicketDiscount(prisma, { eventId, userId: req.user!.id, quantity, subtotal, promoCode, now: new Date(), lock: false });
    const breakdown = await calculatePricing(subtotal, {
      processingFeePaidBy: types[0].event.ticketProcessingFeePaidBy,
      noProcessingFee: paymentMethod === "direct",
      discountAmount: discount.discountAmount,
    });
    return res.json({
      currency: types[0].currency,
      subtotal: breakdown.baseAmount,
      discountAmount: breakdown.discountAmount,
      processingFee: breakdown.processingFeePaidBy === "buyer" ? breakdown.gatewayFeeAmount : 0,
      totalAmount: breakdown.totalAmount,
      promoCode: discount.promo?.code ?? null,
      /** The group tier that applied instead of (or without) a code. */
      groupDiscount: discount.group,
      /** A valid code was typed but the group discount saves more, so the code is not used. */
      promoSkipped: discount.promoSkipped,
    });
  } catch (error) {
    if (error instanceof PromoCodeError) return res.status(409).json({ error: { code: error.code, message: PROMO_MESSAGES[error.code] } });
    throw error;
  }
});

const directReferenceSchema = z.object({ utr: utrSchema }).strict();

/**
 * The buyer paid the organizer in their UPI or bank app and types the payment
 * reference (UTR). Nothing is issued yet: the order waits for the organizer to
 * confirm, and its ticket holds are kept until then (up to DIRECT_PAYMENT_CONFIRM_HOURS).
 * One reference can be used for one order only, across the whole platform.
 */
router.post("/:orderId/direct-payment", eventTicketOrderRateLimit, async (req, res) => {
  const parsed = directReferenceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const utr = parsed.data.utr;
  const userId = req.user!.id;

  const scope = await prisma.eventTicketOrder.findFirst({ where: { id: req.params.orderId, userId }, select: { id: true, paymentId: true } });
  if (!scope) return res.status(404).json({ error: "Order not found" });

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${scope.paymentId} FOR UPDATE`;
      const order = await tx.eventTicketOrder.findUnique({
        where: { id: scope.id },
        include: { payment: true, reservations: { select: { id: true, status: true, expiresAt: true }, orderBy: { id: "asc" } } },
      });
      if (!order || order.userId !== userId) throw new Error("ORDER_NOT_FOUND");
      if (!isDirectPayment(order.payment)) throw new Error("NOT_DIRECT");
      const reference = directProviderPaymentId(utr);
      // The same reference sent twice for this order is a harmless retry.
      if (order.payment.status === "pending" && order.payment.providerPaymentId === reference) return { order, replayed: true };
      if (order.status !== "PAYMENT_PENDING" || (order.payment.status !== "created" && order.payment.status !== "pending")) throw new Error("NOT_AWAITING_REFERENCE");
      const now = new Date();
      if (order.reservations.length === 0 || order.reservations.some((reservation) => reservation.status !== "ACTIVE" || reservation.expiresAt <= now)) throw new Error("HOLD_EXPIRED");

      // A buyer may correct a mistyped reference until the organizer decides; the deadline does not move.
      const correcting = order.payment.status === "pending";
      const confirmBy = correcting ? order.reservations[0].expiresAt : new Date(now.getTime() + DIRECT_PAYMENT_CONFIRM_HOURS * 60 * 60_000);
      await tx.payment.update({
        where: { id: order.paymentId },
        data: {
          status: "pending",
          providerPaymentId: reference,
          gateway: "upi_direct",
          gatewayRefId: utr,
          metadata: { method: "direct", utr, submittedAt: now.toISOString(), confirmBy: confirmBy.toISOString() },
        },
      });
      if (!correcting) await tx.eventTicketReservation.updateMany({ where: { orderId: order.id, status: "ACTIVE" }, data: { expiresAt: confirmBy } });
      await keepGroupsOfReservations(tx, order.id, now);
      const updated = await tx.eventTicketOrder.findUniqueOrThrow({ where: { id: order.id }, include: { payment: true, reservations: { select: { id: true, status: true, expiresAt: true }, orderBy: { id: "asc" } } } });
      return { order: updated, replayed: false };
    });
    if (!result.replayed) {
      await logAudit({ actorUserId: userId, action: "payment.direct.reference_submitted", entityType: "Payment", entityId: scope.paymentId, metadata: { eventTicketOrderId: scope.id, eventId: result.order.eventId } });
    }
    return res.json({ order: buyerOrder(result.order), payment: buyerPayment(result.order.payment), confirmBy: result.order.reservations[0]?.expiresAt ?? null });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return res.status(409).json({ error: "This payment reference was already used for another order. Check the number in your UPI app.", code: "DIRECT_REFERENCE_USED" });
    }
    const code = error instanceof Error ? error.message : "UNKNOWN";
    const errors: Record<string, [number, string]> = {
      ORDER_NOT_FOUND: [404, "Order not found"],
      NOT_DIRECT: [409, "This order is paid through the payment gateway, not directly to the organizer"],
      NOT_AWAITING_REFERENCE: [409, "This order is no longer waiting for a payment reference"],
      HOLD_EXPIRED: [409, "Your hold on these tickets has ended. If you already paid, contact the organizer with your payment reference."],
    };
    if (errors[code]) return res.status(errors[code][0]).json({ error: errors[code][1], code });
    throw error;
  }
});

router.get("/mine", async (req, res) => {
  const orders = await prisma.eventTicketOrder.findMany({ where: { userId: req.user!.id, ...ownOrders(req.user!) }, include: { payment: true, event: { select: { id: true, title: true } }, reservations: { include: { eventTicketType: true }, orderBy: { id: "asc" } } }, orderBy: { createdAt: "desc" } });
  res.json({ orders: orders.map(buyerOrder) });
});

/**
 * The invoice for one of my paid ticket orders. Built from what was stored
 * when the order was paid, so it agrees with what I was charged. A free order
 * has no invoice.
 */
router.get("/:orderId/invoice", async (req, res) => {
  const order = await prisma.eventTicketOrder.findFirst({
    where: { id: req.params.orderId, userId: req.user!.id, ...ownOrders(req.user!) },
    include: {
      payment: { include: { pricingVersion: { select: { taxPercent: true } } } },
      reservations: { include: { eventTicketType: { select: { name: true } } }, orderBy: { id: "asc" } },
      event: { select: { title: true, venue: true, city: true, startDate: true, endDate: true, organizer: { select: { name: true, address: true, gst: true, pan: true } } } },
      user: { select: { fullName: true, email: true } },
      promoCode: { select: { code: true } },
    },
  });
  if (!order) return res.status(404).json({ error: "Order not found" });
  const payment = order.payment;
  if (!payment || !["paid", "partially_refunded", "refunded"].includes(payment.status)) {
    return res.status(409).json({ error: "An invoice is available once your payment is confirmed." });
  }
  if (Number(payment.amount) <= 0) return res.status(409).json({ error: "A free order has no invoice." });

  const reservations = order.reservations;
  const invoice = buildTicketInvoice({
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
    lines: reservations.map((reservation) => ({ ticketTypeName: reservation.eventTicketType.name, quantity: reservation.quantity, unitPrice: reservation.unitPrice })),
    event: { name: order.event.title, venue: order.event.venue, city: order.event.city, startDate: order.event.startDate, endDate: order.event.endDate },
    seller: { name: order.event.organizer.name, address: order.event.organizer.address, gstin: order.event.organizer.gst, pan: order.event.organizer.pan },
    buyer: { name: order.user.fullName || order.user.email, address: null, gstin: null, pan: null },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "eventTicketOrder.invoice_generated",
    entityType: "Payment",
    entityId: payment.id,
    metadata: { orderId: order.id, invoiceNumber: invoice.invoiceNumber },
  });
  return res.json({ invoice: { ...invoice, discountLabel: invoiceDiscountLabel(order) } });
});

export default router;
