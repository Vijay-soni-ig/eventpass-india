import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { calculatePricing } from "../lib/pricingEngine";
import { getPaymentProvider } from "../lib/payments";
import { getProviderForPayment, PaymentAccountError, resolveCheckoutAccount } from "../lib/paymentAccounts";
import { pricingBreakdownToPaymentData, applyPaymentOutcome } from "../lib/paymentService";
import { logAudit } from "../lib/audit";
import { eventTicketOrderRateLimit, eventTicketReservationRateLimit } from "../middleware/rateLimit";
import { HoldStockError, RESERVATION_TTL_MINUTES, TICKET_HOLD_ERRORS, assertStockAndAttendeeLimit, assertTicketTypeSellable, loadTicketTypeForHold } from "../lib/eventTicketHolds";
import { lockOrganizerForEntitlement, assertCanReserveExhibitionEventTicket, EntitlementError, sendEntitlementError, logEntitlementBlocked } from "../lib/entitlementService";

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
  if (existing.status === "PAYMENT_PENDING" && existing.payment?.providerOrderId) {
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
    order: existing,
    payment: existing.payment,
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

const createSchema = z.object({ reservationId: z.string().uuid() });

router.post("/", eventTicketOrderRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const idempotencyKey = req.header("Idempotency-Key")?.trim().slice(0, 200) || null;

  const replayExistingOrder = async (): Promise<boolean> => {
    if (!idempotencyKey) return false;
    const existing = await prisma.eventTicketOrder.findFirst({
      where: { userId: req.user!.id, idempotencyKey },
      include: { payment: true, reservation: true, reservations: true },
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
      : { provider: getPaymentProvider(), paymentAccountId: null };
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
        if (!current.visitDate) throw new Error("VISIT_DATE_REQUIRED");
        const visitDate = current.visitDate.toISOString().slice(0, 10);
        const startDate = current.event.startDate?.toISOString().slice(0, 10);
        const endDate = current.event.endDate?.toISOString().slice(0, 10);
        if ((startDate && visitDate < startDate) || (endDate && visitDate > endDate)) {
          throw new Error("VISIT_DATE_OUT_OF_RANGE");
        }
      }

      const breakdown = await calculatePricing(Number(current.unitPrice) * current.quantity, { processingFeePaidBy: current.event.ticketProcessingFeePaidBy });
      const payment = await tx.payment.create({ data: { ...pricingBreakdownToPaymentData(breakdown), currency: current.currency, provider: checkoutAccount.provider.name, paymentAccountId: checkoutAccount.paymentAccountId, status: "created" } });
      paymentId = payment.id;
      const order = await tx.eventTicketOrder.create({
        data: { eventId: current.eventId, reservationId: current.id, userId: current.userId, paymentId: payment.id, quantity: current.quantity, unitPrice: current.unitPrice, subtotal: Number(current.unitPrice) * current.quantity, totalAmount: breakdown.totalAmount, currency: current.currency, status: "PAYMENT_PENDING", idempotencyKey },
        include: { reservation: true, payment: true },
      });
      await tx.eventTicketReservation.update({ where: { id: current.id }, data: { orderId: order.id } });
      return { order, payment, breakdown };
    });

    if (created.breakdown.totalAmount === 0) {
      const result = await applyPaymentOutcome(created.payment.id, "paid", { providerPaymentId: `free_${created.payment.id}` });
      const payment = result.payment ?? created.payment;
      await logAudit({ actorUserId: req.user!.id, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { eventId: created.order.eventId, reservationId: created.order.reservationId, paymentId: payment.id, totalAmount: 0 } });
      return res.status(201).json({ order: { ...created.order, status: "PAID" }, payment, checkout: null });
    }

    const provider = checkoutAccount.provider;
    const gatewayOrder = await provider.createOrder({ amount: created.breakdown.totalAmount, currency: created.order.currency, receipt: created.payment.id, notes: { eventId: created.order.eventId, reservationId: reservation.id, eventTicketOrderId: created.order.id, userId: req.user!.id } });
    const payment = await prisma.payment.update({ where: { id: created.payment.id }, data: { providerOrderId: gatewayOrder.providerOrderId, metadata: gatewayOrder.raw as Prisma.InputJsonValue } });
    await logAudit({ actorUserId: req.user!.id, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { eventId: created.order.eventId, reservationId: created.order.reservationId, paymentId: payment.id, totalAmount: created.order.totalAmount } });
    return res.status(201).json({ order: created.order, payment, checkout: { providerOrderId: gatewayOrder.providerOrderId, publicKey: provider.publicKey, amount: created.breakdown.totalAmount, currency: created.order.currency, provider: provider.name } });
  } catch (error) {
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
  })).min(1, "Choose at least one ticket").max(20),
  attendeeName: z.string().trim().min(1).max(200),
  attendeeEmail: z.string().trim().email(),
  attendeePhone: z.string().trim().max(20).optional(),
  visitDate: visitDateSchema.optional(),
})
  .refine((body) => new Set(body.lines.map((line) => line.eventTicketTypeId)).size === body.lines.length, "Each ticket type can appear only once in an order")
  .refine((body) => body.lines.reduce((sum, line) => sum + line.quantity, 0) <= MAX_TICKETS_PER_ORDER, `An order can hold at most ${MAX_TICKETS_PER_ORDER} tickets`);

type CheckoutRequest = z.infer<typeof checkoutSchema>;

/** Whether an order created earlier with this Idempotency-Key was for exactly this request. */
function checkoutMatchesRequest(order: { reservations: Array<{ eventTicketTypeId: string; quantity: number; attendeeName: string; attendeeEmail: string; attendeePhone: string | null; visitDate: Date | null }> }, request: CheckoutRequest) {
  if (order.reservations.length !== request.lines.length) return false;
  return request.lines.every((line) => order.reservations.some((reservation) =>
    reservation.eventTicketTypeId === line.eventTicketTypeId &&
    reservation.quantity === line.quantity &&
    reservation.attendeeName === request.attendeeName &&
    reservation.attendeeEmail === request.attendeeEmail.trim().toLowerCase() &&
    reservation.attendeePhone === (request.attendeePhone?.trim() || null) &&
    (reservation.visitDate?.toISOString().slice(0, 10) ?? null) === (request.visitDate ?? null)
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
      include: { payment: true, reservations: { include: { eventTicketType: true }, orderBy: { id: "asc" } } },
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
  const organizerId = snapshot[0].event.organizerId;
  // An Exhibition's tickets count against the organizer's plan, as in the two-step reservation flow.
  const planLimitOrganizer = snapshot[0].event.exhibition ? organizerId : null;
  const quantityByType = new Map(lines.map((line) => [line.eventTicketTypeId, line.quantity]));
  const estimatedSubtotal = snapshot.reduce((sum, type) => sum + Number(type.price) * (quantityByType.get(type.id) ?? 0), 0);

  // The organizer's own connected account collects the money. Resolved before
  // any lock is taken; a free order never reaches a gateway and needs none.
  let checkoutAccount: Awaited<ReturnType<typeof resolveCheckoutAccount>>;
  try {
    checkoutAccount = estimatedSubtotal > 0
      ? await resolveCheckoutAccount(organizerId)
      : { provider: getPaymentProvider(), paymentAccountId: null };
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
      const tickets = [];
      for (const line of lines) {
        const ticket = await loadTicketTypeForHold(tx, line.eventTicketTypeId, eventId, now);
        assertTicketTypeSellable(ticket, { quantity: line.quantity, visitDate: request.visitDate }, now);
        tickets.push({ ticket, quantity: line.quantity });
      }
      if (new Set(tickets.map(({ ticket }) => ticket.currency)).size > 1) throw new Error("MIXED_CURRENCY");
      // One purchase counts once against the plan's visitor limit, however many types it covers.
      if (planLimitOrganizer && tickets.some(({ ticket }) => ticket.event.exhibition)) await assertCanReserveExhibitionEventTicket(tx, planLimitOrganizer, now);
      for (const { ticket, quantity } of tickets) {
        await assertStockAndAttendeeLimit(tx, ticket, userId, quantity, now);
      }

      const subtotal = tickets.reduce((sum, { ticket, quantity }) => sum + Number(ticket.price) * quantity, 0);
      // The gateway account was chosen from the prices seen before the lock.
      if ((subtotal > 0) !== (estimatedSubtotal > 0)) throw new Error("PRICE_CHANGED");
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId }, select: { ticketProcessingFeePaidBy: true } });
      const currency = tickets[0].ticket.currency;
      const breakdown = await calculatePricing(subtotal, { processingFeePaidBy: event.ticketProcessingFeePaidBy });
      const payment = await tx.payment.create({ data: { ...pricingBreakdownToPaymentData(breakdown), currency, provider: checkoutAccount.provider.name, paymentAccountId: checkoutAccount.paymentAccountId, status: "created" } });
      paymentId = payment.id;
      const totalQuantity = tickets.reduce((sum, { quantity }) => sum + quantity, 0);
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
          currency,
          status: "PAYMENT_PENDING",
          idempotencyKey,
        },
      });
      // Every hold of the order shares one timer.
      const expiresAt = new Date(now.getTime() + RESERVATION_TTL_MINUTES * 60_000);
      for (const { ticket, quantity } of tickets) {
        await tx.eventTicketReservation.create({
          data: {
            eventTicketTypeId: ticket.id,
            eventId,
            userId,
            orderId: order.id,
            attendeeName: request.attendeeName,
            attendeeEmail: request.attendeeEmail.trim().toLowerCase(),
            attendeePhone: request.attendeePhone?.trim() || null,
            quantity,
            visitDate: request.visitDate ? new Date(`${request.visitDate}T00:00:00.000Z`) : null,
            unitPrice: ticket.price,
            currency: ticket.currency,
            status: "ACTIVE",
            expiresAt,
          },
        });
      }
      const fullOrder = await tx.eventTicketOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { payment: true, reservations: { include: { eventTicketType: true }, orderBy: { id: "asc" } } },
      });
      return { order: fullOrder, payment, breakdown, expiresAt };
    });

    const auditMetadata = {
      eventId,
      paymentId: created.payment.id,
      lines: created.order.reservations.map((reservation) => ({ eventTicketTypeId: reservation.eventTicketTypeId, reservationId: reservation.id, quantity: reservation.quantity })),
      expiresAt: created.expiresAt,
    };
    if (created.breakdown.totalAmount === 0) {
      const result = await applyPaymentOutcome(created.payment.id, "paid", { providerPaymentId: `free_${created.payment.id}` });
      const payment = result.payment ?? created.payment;
      await logAudit({ actorUserId: userId, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { ...auditMetadata, totalAmount: 0 } });
      return res.status(201).json({ order: { ...created.order, status: "PAID" }, payment, checkout: null, expiresAt: created.expiresAt });
    }

    const provider = checkoutAccount.provider;
    const gatewayOrder = await provider.createOrder({ amount: created.breakdown.totalAmount, currency: created.order.currency, receipt: created.payment.id, notes: { eventId, eventTicketOrderId: created.order.id, userId } });
    const payment = await prisma.payment.update({ where: { id: created.payment.id }, data: { providerOrderId: gatewayOrder.providerOrderId, metadata: gatewayOrder.raw as Prisma.InputJsonValue } });
    await logAudit({ actorUserId: userId, action: "eventTicketOrder.created", entityType: "EventTicketOrder", entityId: created.order.id, metadata: { ...auditMetadata, totalAmount: created.order.totalAmount } });
    return res.status(201).json({ order: created.order, payment, checkout: { providerOrderId: gatewayOrder.providerOrderId, publicKey: provider.publicKey, amount: created.breakdown.totalAmount, currency: created.order.currency, provider: provider.name }, expiresAt: created.expiresAt });
  } catch (error) {
    if (paymentId && await failCheckoutInitialization(paymentId, error)) {
      return res.status(502).json(CHECKOUT_INITIALIZATION_FAILED);
    }
    if (error instanceof EntitlementError) {
      if (planLimitOrganizer) await logEntitlementBlocked(planLimitOrganizer, userId, error);
      return sendEntitlementError(res, error);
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

router.get("/mine", async (req, res) => {
  const orders = await prisma.eventTicketOrder.findMany({ where: { userId: req.user!.id }, include: { payment: true, reservation: { include: { event: true, eventTicketType: true } }, reservations: { include: { eventTicketType: true }, orderBy: { id: "asc" } } }, orderBy: { createdAt: "desc" } });
  res.json({ orders });
});

export default router;
