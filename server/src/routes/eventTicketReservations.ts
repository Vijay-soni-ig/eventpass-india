import { countSeatsOfType, holdSeats, SEAT_ERRORS } from "../lib/eventSeats";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { RESERVATION_TTL_MINUTES, TICKET_HOLD_ERRORS, assertStockAndAttendeeLimit, assertTicketTypeSellable, loadTicketTypeForHold } from "../lib/eventTicketHolds";
import { requireAuth } from "../middleware/auth";
import { logAudit } from "../lib/audit";
import { emailProven } from "../lib/unprovenEmail";
import { gatewayRefusal } from "../lib/paymentAccounts";
import { assertTicketTurn, SaleLineError, takeTicketTurn } from "../lib/saleLine";
import { isManagedCollection } from "../lib/organizerLedger";
import { eventTicketReservationRateLimit, eventTicketReservationCancelRateLimit } from "../middleware/rateLimit";
import { lockOrganizerForEntitlement, assertCanReserveExhibitionEventTicket, assertWithinEventAttendeeLimit, EntitlementError, sendEntitlementError, logEntitlementBlocked } from "../lib/entitlementService";

const router = Router();
router.use(requireAuth);

const visitDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Visit date must be a valid calendar date");

const createSchema = z.object({
  eventTicketTypeId: z.string().uuid(),
  attendeeName: z.string().trim().min(1).max(200),
  attendeeEmail: z.string().trim().email(),
  attendeePhone: z.string().trim().max(20).optional(),
  quantity: z.number().int().positive().max(100),
  visitDate: visitDateSchema.optional(),
  registrationId: z.string().uuid().optional(),
  /** The seats chosen, for a ticket type that sells by seat. Must match quantity. */
  seatIds: z.array(z.string().uuid()).max(100).optional(),
});

async function validateEventRegistration(
  tx: Prisma.TransactionClient,
  registrationId: string | undefined,
  eventId: string,
  userId: string,
  attendeeEmail: string,
  quantity: number,
): Promise<string | null> {
  if (!registrationId) return null;
  if (quantity !== 1) throw new Error("REGISTERED_ATTENDEE_QUANTITY");

  // Keep the confirmed-registration state stable through reservation creation.
  // Event -> EventTicketType -> EventRegistration is the reservation lock order.
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id"
    FROM "event_registrations"
    WHERE "id" = ${registrationId} AND "eventId" = ${eventId}
    FOR UPDATE
  `;
  if (locked.length === 0) throw new Error("REGISTRATION_NOT_FOUND");

  const registration = await tx.eventRegistration.findUnique({
    where: { id: registrationId },
    select: { id: true, userId: true, email: true, status: true },
  });
  if (!registration) throw new Error("REGISTRATION_NOT_FOUND");
  if (registration.status !== "CONFIRMED") throw new Error("REGISTRATION_NOT_CONFIRMED");
  if (registration.userId && registration.userId !== userId) throw new Error("REGISTRATION_OTHER_ACCOUNT");
  if (!registration.userId && registration.email !== attendeeEmail.trim().toLowerCase()) {
    throw new Error("REGISTRATION_EMAIL_MISMATCH");
  }
  return registration.id;
}

function reservationMatchesRequest(
  reservation: { seats?: Array<{ id: string }>; eventTicketTypeId: string; eventRegistrationId: string | null; attendeeName: string; attendeeEmail: string; attendeePhone: string | null; quantity: number; visitDate: Date | null },
  request: z.infer<typeof createSchema>,
) {
  return (
    reservation.eventTicketTypeId === request.eventTicketTypeId &&
    reservation.eventRegistrationId === (request.registrationId ?? null) &&
    reservation.attendeeName === request.attendeeName &&
    reservation.attendeeEmail === request.attendeeEmail.trim().toLowerCase() &&
    reservation.attendeePhone === (request.attendeePhone?.trim() || null) &&
    reservation.quantity === request.quantity &&
    [...(reservation.seats ?? []).map((seat) => seat.id)].sort().join(",") === [...(request.seatIds ?? [])].sort().join(",") &&
    (reservation.visitDate?.toISOString().slice(0, 10) ?? null) === (request.visitDate ?? null)
  );
}

/**
 * The event fields a reservation response carries. Never the whole row: it holds organizer-only
 * columns, and the join link of an online event is for people who already hold a ticket.
 */
const RESERVATION_EVENT_SELECT = { id: true, title: true, startDate: true, endDate: true, timezone: true } as const;

router.get("/mine", async (req, res) => {
  const now = new Date();
  await prisma.eventTicketReservation.updateMany({ where: { userId: req.user!.id, status: "ACTIVE", expiresAt: { lte: now } }, data: { status: "EXPIRED" } });
  const reservations = await prisma.eventTicketReservation.findMany({
    where: { userId: req.user!.id, ...(emailProven(req.user!) ? {} : { NOT: { order: { is: { counterSale: { isNot: null } } } } }) },
    include: { event: { select: RESERVATION_EVENT_SELECT }, eventTicketType: { select: { id: true, name: true, price: true, currency: true } } },
    orderBy: { createdAt: "desc" },
  });
  res.json({ reservations });
});

router.post("/", eventTicketReservationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const idempotencyKey = req.header("Idempotency-Key")?.trim().slice(0, 200) || null;
  if (idempotencyKey) {
    const existing = await prisma.eventTicketReservation.findFirst({ where: { userId: req.user!.id, idempotencyKey }, include: { event: { select: RESERVATION_EVENT_SELECT }, eventTicketType: true, seats: { select: { id: true } } } });
    if (existing) {
      if (!reservationMatchesRequest(existing, parsed.data)) {
        return res.status(409).json({ error: "Idempotency key has already been used for a different reservation request" });
      }
      return res.status(200).json({ reservation: existing, replayed: true });
    }
  }
  // Set once the ticket's organizer is known, so a plan-limit refusal can be logged against it.
  let planLimitOrganizerId: string | null = null;
  try {
    // Event lifecycle/module changes lock the Event row. Take that same lock
    // before the ticket-type lock so a pause, archive, visibility change, or
    // TICKETING toggle cannot commit between the availability check and hold.
    const ticketTypeSnapshot = await prisma.eventTicketType.findUnique({
      where: { id: parsed.data.eventTicketTypeId },
      select: { eventId: true, price: true, event: { select: { organizerId: true, exhibition: { select: { id: true } } } } },
    });
    if (!ticketTypeSnapshot) throw new Error("TICKET_NOT_FOUND");
    await assertTicketTurn(ticketTypeSnapshot.eventId, req.user!.id);
    // A paid ticket held here is paid through the organizer's gateway (POST /api/event-ticket-orders). When that
    // can't take the payment, refuse now instead of holding stock the buyer can never pay for. Free tickets need no
    // account. Same rule as checkout (resolveCheckoutAccount).
    if (Number(ticketTypeSnapshot.price) > 0) {
      const account = await prisma.organizerPaymentAccount.findUnique({ where: { organizerId: ticketTypeSnapshot.event.organizerId }, select: { status: true, mode: true } });
      const refusal = (await isManagedCollection(ticketTypeSnapshot.event.organizerId)) ? null : gatewayRefusal(account);
      if (refusal) {
        return res.status(409).json({ error: "Paid tickets for this event aren't on sale yet: the organizer hasn't finished setting up payments.", code: refusal.code });
      }
    }
    // An Exhibition's tickets count against the organizer's plan (visitor limit, subscription status), as they did
    // before checkout moved to Events. Same lock order as every other entitlement writer: organizer, then event.
    const planLimitOrganizer = ticketTypeSnapshot.event.exhibition ? ticketTypeSnapshot.event.organizerId : null;
    planLimitOrganizerId = ticketTypeSnapshot.event.organizerId;

    const reservation = await prisma.$transaction(async (tx) => {
      if (planLimitOrganizer) await lockOrganizerForEntitlement(tx, planLimitOrganizer);
      const eventLocked = await tx.$queryRaw<{ id: string }[]>`SELECT /* event-ticket-reservation */ "id" FROM "events" WHERE "id" = ${ticketTypeSnapshot.eventId} FOR UPDATE`;
      if (eventLocked.length === 0) throw new Error("TICKET_NOT_AVAILABLE");

      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "event_ticket_types" WHERE "id" = ${parsed.data.eventTicketTypeId} AND "eventId" = ${ticketTypeSnapshot.eventId} FOR UPDATE`;
      if (locked.length === 0) throw new Error("TICKET_NOT_FOUND");
      const now = new Date();
      await takeTicketTurn(tx, ticketTypeSnapshot.eventId, req.user!.id, now);
      const ticket = await loadTicketTypeForHold(tx, parsed.data.eventTicketTypeId, ticketTypeSnapshot.eventId, now);
      assertTicketTypeSellable(ticket, parsed.data, now);
      const linkedExhibition = ticket.event.exhibition;
      if (planLimitOrganizer && linkedExhibition) await assertCanReserveExhibitionEventTicket(tx, planLimitOrganizer, now);
      await assertWithinEventAttendeeLimit(tx, ticketTypeSnapshot.event.organizerId, ticket.eventId, parsed.data.quantity, now);
      const eventRegistrationId = await validateEventRegistration(
        tx,
        parsed.data.registrationId,
        ticket.eventId,
        req.user!.id,
        parsed.data.attendeeEmail,
        parsed.data.quantity,
      );
      await assertStockAndAttendeeLimit(tx, ticket, req.user!.id, parsed.data.quantity, now);
      // A seated ticket type needs exactly as many seats as tickets; a plain one takes none.
      const seatIds = parsed.data.seatIds ?? [];
      const seatCount = await countSeatsOfType(tx, ticket.id);
      if (seatCount > 0 && seatIds.length !== parsed.data.quantity) throw new Error("SEATS_REQUIRED");
      if (seatCount === 0 && seatIds.length > 0) throw new Error("SEATS_NOT_ALLOWED");
      const created = await tx.eventTicketReservation.create({ data: { eventTicketTypeId: ticket.id, eventId: ticket.eventId, userId: req.user!.id, eventRegistrationId, attendeeName: parsed.data.attendeeName, attendeeEmail: parsed.data.attendeeEmail.trim().toLowerCase(), attendeePhone: parsed.data.attendeePhone?.trim() || null, quantity: parsed.data.quantity, visitDate: parsed.data.visitDate ? new Date(`${parsed.data.visitDate}T00:00:00.000Z`) : null, unitPrice: ticket.price, currency: ticket.currency, status: "ACTIVE", idempotencyKey, expiresAt: new Date(Date.now() + RESERVATION_TTL_MINUTES * 60_000) }, include: { event: { select: RESERVATION_EVENT_SELECT }, eventTicketType: true } });
      if (seatIds.length > 0) await holdSeats(tx, { eventId: ticket.eventId, ticketTypeId: ticket.id, seatIds, reservationId: created.id, userId: req.user!.id, now, maxHeldPerUser: ticket.maxPerOrder });
      return created;
    });
    await logAudit({ actorUserId: req.user!.id, action: "eventTicketReservation.created", entityType: "EventTicketReservation", entityId: reservation.id, metadata: { eventId: reservation.eventId, eventTicketTypeId: reservation.eventTicketTypeId, eventRegistrationId: reservation.eventRegistrationId, quantity: reservation.quantity, visitDate: reservation.visitDate, expiresAt: reservation.expiresAt } });
    return res.status(201).json({ reservation, expiresInSeconds: RESERVATION_TTL_MINUTES * 60 });
  } catch (error) {
    if (error instanceof EntitlementError) {
      if (planLimitOrganizerId) await logEntitlementBlocked(planLimitOrganizerId, req.user!.id, error);
      return sendEntitlementError(res, error);
    }
    if (error instanceof SaleLineError) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
    const code = error instanceof Error ? error.message : "UNKNOWN";
    const errors: Record<string, { status: number; message: string }> = {
      ...TICKET_HOLD_ERRORS,
      ...Object.fromEntries(Object.entries(SEAT_ERRORS).map(([code, message]) => [code, { status: 409, message }])),
      REGISTERED_ATTENDEE_QUANTITY: { status: 400, message: "A registered attendee ticket purchase must contain exactly one ticket" },
      REGISTRATION_NOT_FOUND: { status: 404, message: "Registration not found" },
      REGISTRATION_NOT_CONFIRMED: { status: 409, message: "Registration must be confirmed before purchasing a ticket" },
      REGISTRATION_OTHER_ACCOUNT: { status: 403, message: "Registration belongs to another account" },
      REGISTRATION_EMAIL_MISMATCH: { status: 400, message: "Ticket attendee email must match the registration email" },
    };
    const mapped = errors[code];
    if (mapped) return res.status(mapped.status).json({ error: mapped.message });
    if (idempotencyKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const winner = await prisma.eventTicketReservation.findFirst({
        where: { userId: req.user!.id, idempotencyKey },
        include: { event: { select: RESERVATION_EVENT_SELECT }, eventTicketType: true, seats: { select: { id: true } } },
      });
      if (winner) {
        if (!reservationMatchesRequest(winner, parsed.data)) {
          return res.status(409).json({ error: "Idempotency key has already been used for a different reservation request" });
        }
        return res.status(200).json({ reservation: winner, replayed: true });
      }
    }
    throw error;
  }
});

router.post("/:id/cancel", eventTicketReservationCancelRateLimit, async (req, res) => {
  try {
    // Order creation takes this same row lock before checking the reservation
    // lifecycle. Serializing both operations prevents cancellation from racing
    // with order creation and leaving a payment-pending order for a cancelled
    // reservation.
    const updated = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "event_ticket_reservations" WHERE "id" = ${req.params.id} AND "userId" = ${req.user!.id} FOR UPDATE`;
      if (locked.length === 0) throw new Error("RESERVATION_NOT_FOUND");

      const current = await tx.eventTicketReservation.findUnique({
        where: { id: req.params.id },
        include: { order: { select: { id: true, status: true } } },
      });
      if (!current || current.userId !== req.user!.id) throw new Error("RESERVATION_NOT_FOUND");
      if (current.status !== "ACTIVE") throw new Error("RESERVATION_NOT_ACTIVE");
      if (current.order) throw new Error("ORDER_ALREADY_CREATED");

      return tx.eventTicketReservation.update({
        where: { id: current.id },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
    });

    await logAudit({ actorUserId: req.user!.id, action: "eventTicketReservation.cancelled", entityType: "EventTicketReservation", entityId: updated.id, metadata: { eventId: updated.eventId, quantity: updated.quantity } });
    return res.json({ reservation: updated });
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    if (code === "RESERVATION_NOT_FOUND") return res.status(404).json({ error: "Reservation not found" });
    if (code === "RESERVATION_NOT_ACTIVE") return res.status(409).json({ error: "Reservation is no longer active" });
    if (code === "ORDER_ALREADY_CREATED") return res.status(409).json({ error: "A ticket order already exists for this reservation and cannot be cancelled here" });
    throw error;
  }
});

export default router;
