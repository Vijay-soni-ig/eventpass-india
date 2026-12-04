import { expireStaleLegacyTicketBookings } from "../lib/legacyTicketBookingExpiry";
import { Router } from "express";
import { eventHasEnded } from "../lib/eventLifecycle";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { bookingCreationRateLimit, eventTicketCheckInRateLimit } from "../middleware/rateLimit";
import { isPlatformAdmin, organizerIdsWithPermission } from "../lib/access";
import { can, organizerRoleToRole } from "../lib/permissions";
import { withLockedExhibitionAccess } from "../lib/lockedExhibitionAccess";
import { createOrderForPayment, pricingBreakdownToPaymentData } from "../lib/paymentService";
import { calculatePricing } from "../lib/pricingEngine";
import { getProviderForPayment, PaymentAccountError } from "../lib/paymentAccounts";
import { generateQrDataUrl } from "../lib/qrcode";
import { parseExhibitorPassToken } from "../lib/exhibitorPass";
import { dateString } from "../lib/validation";
import { logAudit } from "../lib/audit";
import { canCheckInForExhibitionStatus } from "../lib/scannerEligibility";
import {
  lockOrganizerForEntitlement,
  assertCanRegisterVisitor,
  EntitlementError,
  sendEntitlementError,
  logEntitlementBlocked,
} from "../lib/entitlementService";
import { getTicketInventoryUsage } from "../lib/ticketInventory";
import { linkedExhibitionCheckoutActive } from "../lib/linkedExhibitionCheckout";

const router = Router();

router.use(requireAuth);

// -------- Ticket bookings --------

// Phase 23.4: MAX_QUANTITY_PER_BOOKING mirrors BookingFlow.tsx's own existing
// `maxQuantity` UX cap (Math.min(10, remaining)) — that frontend cap was
// documented as "UX preview only," but nothing server-side actually enforced
// any ceiling beyond raw stock availability, so a direct API call could
// request an arbitrarily large quantity as long as stock allowed it. This
// isn't inventing a new business rule; it's making the already-chosen UX
// number authoritative, matching this route's own "frontend restrictions are
// UX only, backend must remain authoritative" principle for every other
// field here.
const MAX_QUANTITY_PER_BOOKING = 10;

const createTicketBookingSchema = z.object({
  exhibitionId: z.string(),
  ticketTypeId: z.string(),
  attendeeName: z.string().trim().min(1).max(200),
  attendeeEmail: z.string().trim().email(),
  attendeePhone: z.string().trim().max(20).optional(),
  quantity: z.number().int().positive().max(MAX_QUANTITY_PER_BOOKING),
  visitDate: dateString.optional(),
  // Optional bridge to the universal Event registration lifecycle. Legacy
  // exhibition ticket purchases remain valid without this field.
  registrationId: z.string().uuid().optional(),
});

// ---------------------------------------------------------------------------
// Phase 21B (P1-1 fix): idempotent booking creation.
//
// A client sends an "Idempotency-Key" header representing one booking
// INTENT — generated once per attempt to buy a ticket (button click / page
// load), not once per HTTP retry of that same attempt. A refresh, a
// double-click, or a network-retry of the same intent must resolve to the
// exact same booking; a genuinely new purchase must use a new key.
//
// No key present: request proceeds with no dedup protection at all — the
// pre-Phase-21B behavior, preserved deliberately rather than silently
// forced, since older/unmodified clients still exist and refusing them
// outright would just move the dead end from "duplicate booking" to
// "booking blocked."
//
// Same key, same buyer, already used: the ORIGINAL booking is returned as-is
// (200, not 201) — the new request body is never re-validated against the
// old one. This is standard idempotency-key semantics (a la Stripe): the
// key is a promise "resolve this intent exactly once," not a checksum of
// the payload, so a payload that changed under the same key is simply
// ignored in favor of what already happened. Never a security issue, since
// the lookup is scoped to (buyerUserId, idempotencyKey) — no caller can
// read or replay another user's key.
/**
 * A replayed (idempotency-deduplicated) response must still let the client
 * reopen an unresolved payment — returning `order: null` unconditionally
 * would make the frontend treat every replay as "free ticket, already
 * settled" and jump straight to a false confirmation. Reconstructs the same
 * shape createOrderForPayment returns from the persisted Payment row
 * instead of re-creating a second gateway order for the exact same intent.
 */
async function buildReplayOrder(payment: { status: string; provider: string | null; providerOrderId: string | null; paymentAccountId: string | null; amount: Prisma.Decimal | number | string; currency: string } | null) {
  if (!payment || payment.status === "paid" || !payment.providerOrderId) return null;
  const provider = await getProviderForPayment(payment);
  return { providerOrderId: payment.providerOrderId, publicKey: provider.publicKey, amount: Number(payment.amount), currency: payment.currency, provider: payment.provider ?? provider.name };
}

/**
 * Phase 21C (P2-3 fix): TicketType.quantity is the total allotment, never
 * decremented on its own — remaining stock is always (quantity - sum of
 * still-consuming bookings), computed fresh here rather than cached
 * anywhere. Previously nothing enforced this at booking time at all (only
 * the organizer-wide visitor-limit entitlement capped total registrations);
 * a ticket type could be oversold without limit. Reuses the exact same
 * "what counts as consumed" status list the visitor-limit entitlement check
 * already uses (NON_CONSUMING_TICKET_STATUSES), so the two capacity
 * concepts never disagree about which bookings count.
 */
class InsufficientStockError extends Error {
  constructor(public remaining: number) {
    super(remaining > 0 ? `Only ${remaining} ticket(s) remaining for this ticket type` : "This ticket type is sold out");
  }
}

async function validateTicketingRegistration(
  registrationId: string | undefined,
  exhibitionId: string,
  buyerUserId: string,
  attendeeEmail: string,
  quantity: number,
) {
  if (!registrationId) return null;

  if (quantity !== 1) {
    throw new Error("A registered attendee ticket purchase must contain exactly one ticket");
  }

  const registration = await prisma.eventRegistration.findUnique({
    where: { id: registrationId },
    include: {
      event: {
        select: {
          exhibition: { select: { id: true } },
          moduleEnablements: {
            where: { moduleType: "TICKETING", enabled: true },
            select: { id: true },
          },
        },
      },
    },
  });

  if (!registration) throw new Error("Registration not found");
  if (registration.status !== "CONFIRMED") throw new Error("Registration must be confirmed before purchasing a ticket");
  if (registration.event.exhibition?.id !== exhibitionId) {
    throw new Error("Registration does not belong to this exhibition");
  }
  if (registration.event.moduleEnablements.length === 0) {
    throw new Error("Ticketing is not enabled for this registered event");
  }

  // Authenticated registrations are hard-bound to their account. Anonymous
  // registrations can continue after sign-in only when the attendee email
  // matches exactly (case-insensitive); the registration itself is never
  // treated as proof of account ownership.
  if (registration.userId && registration.userId !== buyerUserId) {
    throw new Error("Registration belongs to another account");
  }
  if (!registration.userId && registration.email !== attendeeEmail.trim().toLowerCase()) {
    throw new Error("Ticket attendee email must match the registration email");
  }

  return registration;
}

async function assertTicketTypeHasStock(
  tx: Prisma.TransactionClient,
  ticketTypeId: string,
  quantityRequested: number,
  eventId: string | null,
): Promise<void> {
  // Use the same lock order as the Universal Event reservation writer:
  // Event -> mapped EventTicketType -> legacy TicketType. This keeps a
  // future linked-Exhibition Event reservation from racing this legacy
  // booking path for the final ticket. The linked-Exhibition checkout guard
  // remains in place until the full cutover is separately accepted.
  let eventTicketTypeId: string | null = null;
  if (eventId) {
    const eventLocked = await tx.$queryRaw<{ id: string }[]>`SELECT /* legacy-ticket-booking */ "id" FROM "events" WHERE "id" = ${eventId} FOR UPDATE`;
    if (eventLocked.length > 0) {
      const mapped = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "event_ticket_types" WHERE "eventId" = ${eventId} AND "legacyTicketTypeId" = ${ticketTypeId} FOR UPDATE`;
      eventTicketTypeId = mapped[0]?.id ?? null;
    }
  }

  const locked = await tx.$queryRaw<{ quantity: number }[]>`SELECT "quantity" FROM "ticket_types" WHERE "id" = ${ticketTypeId} FOR UPDATE`;
  const totalQuantity = locked[0]?.quantity ?? 0;
  const usage = await getTicketInventoryUsage(tx, { legacyTicketTypeId: ticketTypeId, eventTicketTypeId });
  const remaining = totalQuantity - usage.totalConsumedQuantity;
  if (quantityRequested > remaining) {
    throw new InsufficientStockError(remaining);
  }
}

router.post("/tickets", bookingCreationRateLimit, async (req, res) => {
  const parsed = createTicketBookingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { exhibitionId, ticketTypeId, quantity, visitDate, registrationId, ...attendee } = parsed.data;

  const idempotencyKeyHeader = req.header("Idempotency-Key");
  const idempotencyKey = idempotencyKeyHeader?.trim() ? idempotencyKeyHeader.trim().slice(0, 200) : null;

  if (idempotencyKey) {
    const existing = await prisma.ticketBooking.findFirst({
      where: { buyerUserId: req.user!.id, idempotencyKey },
      include: { payment: true },
    });
    if (existing) {
      return res.status(200).json({ booking: existing, payment: existing.payment, order: await buildReplayOrder(existing.payment), replayed: true });
    }
  }

  // Phase 23.4: `visible: true` was missing here — a hidden ticket type
  // (visible: false, e.g. an organizer-internal/complimentary type not
  // meant to be publicly purchasable) was excluded from every public
  // read (GET /api/public/exhibitions/:id already filters `visible: true`)
  // but was NOT excluded from this write path — a visitor who somehow
  // learned a hidden ticket type's id (it's never rendered, but ids aren't
  // secret) could still POST a real booking against it. Now scoped
  // identically to the public read path.
  const ticketType = await prisma.ticketType.findFirst({
    where: {
      id: ticketTypeId,
      exhibitionId,
      visible: true,
      exhibition: { status: "live", visibility: "public", OR: [{ eventId: null }, { event: { archivedAt: null } }] },
    },
    include: { exhibition: { select: { organizerId: true, eventId: true, startDate: true, endDate: true, event: { select: { ticketProcessingFeePaidBy: true } } } } },
  });
  if (!ticketType) return res.status(404).json({ error: "Ticket type not found" });
  // An exhibition stays "live" until someone completes it, so the dates decide when selling stops.
  if (eventHasEnded(ticketType.exhibition)) {
    return res.status(409).json({ error: "This event has ended, so tickets are no longer on sale", code: "EVENT_ENDED" });
  }
  // Same rule as Event checkout: a visit date must be one of the event days.
  if (visitDate) {
    const visitDay = new Date(visitDate).toISOString().slice(0, 10);
    const startDate = ticketType.exhibition.startDate?.toISOString().slice(0, 10);
    const endDate = ticketType.exhibition.endDate?.toISOString().slice(0, 10);
    if ((startDate && visitDay < startDate) || (endDate && visitDay > endDate)) {
      return res.status(400).json({ error: "Visit date must fall within the Exhibition dates", code: "VISIT_DATE_OUT_OF_RANGE" });
    }
  }
  const organizerId = ticketType.exhibition.organizerId;

  // Once linked-Exhibition checkout is cut over, new purchases must use the
  // Universal Event lifecycle. Keeping this legacy create open would mint a
  // parallel TicketBooking/Payment that Event-based reporting cannot see.
  // Existing bookings stay readable and check-in compatible; an idempotent
  // replay of a booking made before the cutover returned above, untouched.
  // No query is made unless both cutover flags are on.
  const cutover = await linkedExhibitionCheckoutActive(prisma, exhibitionId);
  if (cutover.active) {
    return res.status(409).json({
      error: "This exhibition now sells tickets through Event checkout. Please use the Event ticket checkout.",
      code: "LINKED_EVENT_CHECKOUT_REQUIRED",
      eventId: cutover.eventId,
    });
  }

  let registration;
  try {
    registration = await validateTicketingRegistration(
      registrationId,
      exhibitionId,
      req.user!.id,
      attendee.attendeeEmail,
      quantity,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Registration validation failed";
    return res.status(409).json({ error: message });
  }

  const unitPrice = Number(ticketType.price);
  const amount = unitPrice * quantity;

  // Free tickets (amount 0) skip the gateway entirely — there is nothing
  // for a signature or webhook to verify, so the Payment is created
  // already "paid" rather than routed through a pointless checkout step.
  // Every priced ticket starts unpaid: a Payment/gateway order is created
  // up front, and the booking only ever reaches paymentStatus "paid" via a
  // verified checkout signature or webhook (see routes/payments.ts,
  // routes/paymentWebhooks.ts) — never from this create call itself.
  let opened;
  try {
    opened =
    amount === 0
      ? {
          payment: await prisma.payment.create({
            data: {
              ...pricingBreakdownToPaymentData(await calculatePricing(0)),
              currency: "INR",
              provider: "free",
              status: "paid",
            },
          }),
          order: null,
        }
      : await createOrderForPayment({
          baseAmount: amount,
          processingFeePaidBy: ticketType.exhibition.event?.ticketProcessingFeePaidBy,
          organizerId,
          notes: { exhibitionId, ticketTypeId, buyerUserId: req.user!.id },
        });
  } catch (error) {
    if (error instanceof PaymentAccountError) return res.status(409).json({ error: error.message, code: error.code });
    throw error;
  }
  const { payment, order } = opened;

  // The entitlement check + the actual TicketBooking write (the operation
  // that consumes a "visitor" slot) happen together inside one locked
  // transaction, AFTER the payment/gateway order above — never before,
  // since lockOrganizerForEntitlement's lock must never be held across a
  // network call to the payment provider (see that function's own doc
  // comment). The one accepted cost: on the rare race where this
  // organizer's visitor limit fills up between the payment-order call
  // above and this check, the just-created Payment/gateway order is
  // orphaned (never attached to a booking). This is harmless — an unused
  // order for a paid ticket costs nothing and settles nothing; a free
  // ticket's Payment row is a local, no-op record either way — and is the
  // standard, accepted trade-off for not holding a database lock across an
  // external network call.
  // Release this ticket type's abandoned checkouts first, so a stale unpaid
  // booking never makes the event look sold out (works even where the
  // background expiry loop is not enabled).
  await expireStaleLegacyTicketBookings({ ticketTypeId });

  try {
    const booking = await prisma.$transaction(async (tx) => {
      await lockOrganizerForEntitlement(tx, organizerId);
      await assertCanRegisterVisitor(tx, organizerId);
      await assertTicketTypeHasStock(tx, ticketTypeId, quantity, ticketType.exhibition.eventId);
      return tx.ticketBooking.create({
        data: {
          exhibitionId,
          ticketTypeId,
          buyerUserId: req.user!.id,
          quantity,
          unitPrice,
          amountPaid: amount,
          paymentStatus: amount === 0 ? "paid" : "created",
          paymentId: payment.id,
          eventRegistrationId: registration?.id,
          idempotencyKey,
          visitDate: visitDate ? new Date(visitDate) : undefined,
          ...attendee,
        },
      });
    });
    // Phase 23.4: no other successful outcome of this route wrote an audit
    // record at all (only the entitlement-blocked failure path did, via
    // logEntitlementBlocked below) — every comparable mutation elsewhere in
    // this codebase (organizer follow/unfollow, event save/unsave, profile
    // updates) logs on success, so a real booking — a far more consequential
    // action than a toggle — should too. Fire-and-forget: logAudit itself
    // never throws back to the caller (see lib/audit.ts), so this can't turn
    // a successful booking into a failed response.
    await logAudit({
      actorUserId: req.user!.id,
      action: "booking.created",
      entityType: "TicketBooking",
      entityId: booking.id,
      metadata: { exhibitionId, ticketTypeId, quantity, amount, registrationId: registration?.id ?? null },
    });
    res.status(201).json({ booking, payment, order });
  } catch (err) {
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(organizerId, req.user!.id, err);
      return sendEntitlementError(res, err);
    }
    if (err instanceof InsufficientStockError) {
      return res.status(409).json({ error: err.message, remaining: err.remaining });
    }
    // A concurrent request for the same (buyerUserId, idempotencyKey) intent
    // won the race and created its booking first — the (buyerUserId,
    // idempotencyKey) unique constraint rejects this one. The just-created
    // Payment/gateway order for THIS request is orphaned (same accepted
    // trade-off as the entitlement race above, documented at the top of this
    // handler) — surface the winner's real booking instead of a raw 500.
    if (idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const winner = await prisma.ticketBooking.findFirst({
        where: { buyerUserId: req.user!.id, idempotencyKey },
        include: { payment: true },
      });
      if (winner) {
        return res.status(200).json({ booking: winner, payment: winner.payment, order: await buildReplayOrder(winner.payment), replayed: true });
      }
    }
    throw err;
  }
});

router.get("/tickets/:id/qr", async (req, res) => {
  const booking = await prisma.ticketBooking.findFirst({
    where: { id: req.params.id, buyerUserId: req.user!.id },
  });
  if (!booking) return res.status(404).json({ error: "Booking not found" });

  const qrImage = await generateQrDataUrl(booking.qrCode);
  res.json({ qrCode: booking.qrCode, qrImage });
});

router.get("/tickets/mine", async (req, res) => {
  const bookings = await prisma.ticketBooking.findMany({
    where: { buyerUserId: req.user!.id },
    include: { exhibition: true, ticketType: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ bookings });
});

// UI-04 — single-ticket detail for the visitor who owns it. Mirrors
// GET /tickets/:id/qr's exact ownership check (buyerUserId from the
// authenticated session, never a client-supplied id) and GET /tickets/mine's
// include shape, so a "ticket details" page has a real endpoint to
// deep-link/refresh against instead of only ever deriving detail from the
// full list client-side. A booking that exists but belongs to someone else
// 404s identically to one that doesn't exist at all — never a 403 — so this
// can't be used to enumerate other visitors' ticket ids.
router.get("/tickets/:id", async (req, res) => {
  const booking = await prisma.ticketBooking.findFirst({
    where: { id: req.params.id, buyerUserId: req.user!.id },
    include: { exhibition: true, ticketType: true },
  });
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  res.json({ booking });
});

router.get("/tickets/lookup/:qrCode", requireOrganizerAccess, async (req, res) => {
  // Resolve only the Exhibition scope first; no booking details are returned
  // until the scanner permission is revalidated under the organizer lock.
  const candidate = await prisma.ticketBooking.findFirst({
    where: { qrCode: req.params.qrCode },
    select: { exhibitionId: true },
  });
  if (!candidate) return res.status(404).json({ error: "Booking not found" });

  const booking = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) =>
    tx.ticketBooking.findFirst({
      where: { qrCode: req.params.qrCode, exhibitionId: exhibition.id },
      include: {
        exhibition: true,
        ticketType: true,
        checkIns: { orderBy: { scannedAt: "desc" }, take: 1, include: { scannedByUser: { select: { fullName: true, email: true } } } },
      },
    }),
  );
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  return res.json({ booking });
});

// Resolve a scanned exhibitor entry pass (QR) to the booking it stands for. Organizer-scoped
// exactly like the visitor ticket lookup: the signature is checked first (a forged or malformed
// token is indistinguishable from an unknown one), then scanner permission is revalidated under
// the exhibition lock before any business detail is returned.
router.get("/stalls/pass/:token", requireOrganizerAccess, async (req, res) => {
  const stallBookingId = parseExhibitorPassToken(req.params.token);
  if (!stallBookingId) return res.status(404).json({ error: "Pass not found" });
  const candidate = await prisma.stallBooking.findUnique({ where: { id: stallBookingId }, select: { exhibitionId: true } });
  if (!candidate) return res.status(404).json({ error: "Pass not found" });

  const booking = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) =>
    tx.stallBooking.findFirst({
      where: { id: stallBookingId, exhibitionId: exhibition.id },
      select: {
        id: true,
        paymentStatus: true,
        payment: { select: { status: true } },
        stall: { select: { code: true, stallType: true, size: true } },
        exhibitionExhibitor: { select: { business: { select: { companyName: true, logoUrl: true } } } },
        exhibition: { select: { name: true, event: { select: { title: true } } } },
      },
    }),
  );
  if (!booking) return res.status(404).json({ error: "Pass not found" });
  // A refunded or unpaid booking no longer entitles the exhibitor to a stall.
  const valid = booking.payment?.status === "paid";
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibitor.pass_verified",
    entityType: "StallBooking",
    entityId: booking.id,
    metadata: { valid, exhibitionId: candidate.exhibitionId },
  });
  return res.json({
    valid,
    pass: {
      bookingId: booking.id,
      businessName: booking.exhibitionExhibitor?.business.companyName ?? null,
      logoUrl: booking.exhibitionExhibitor?.business.logoUrl ?? null,
      stall: booking.stall,
      exhibitionName: booking.exhibition.event?.title ?? booking.exhibition.name,
      paymentStatus: booking.payment?.status ?? booking.paymentStatus,
    },
  });
});

const checkInSchema = z.object({
  // Re-entry/correction on a ticket that's already checked in. Requires
  // checkin:override (owner/admin only) — a plain scanner cannot self-
  // authorize a duplicate check-in just by retrying.
  force: z.boolean().optional(),
});

router.patch("/tickets/:id/check-in", requireOrganizerAccess, eventTicketCheckInRateLimit, async (req, res) => {
  // Resolve only the Exhibition scope before taking locks. The booking and its
  // current state are re-read after organizer membership and Exhibition
  // lifecycle state have been serialized.
  const candidate = await prisma.ticketBooking.findUnique({
    where: { id: req.params.id },
    select: { exhibitionId: true },
  });
  if (!candidate) return res.status(404).json({ error: "Booking not found" });

  const result = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) => {
    const booking = await tx.ticketBooking.findFirst({
      where: { id: req.params.id, exhibitionId: exhibition.id },
      include: {
        exhibition: { select: { status: true } },
        checkIns: { orderBy: { scannedAt: "desc" }, take: 1, include: { scannedByUser: { select: { fullName: true, email: true } } } },
      },
    });
    if (!booking) return { kind: "not_found" as const };

    const parsed = checkInSchema.safeParse(req.body ?? {});
    if (!parsed.success) return { kind: "bad_request" as const, error: parsed.error.issues[0].message };

    if (!canCheckInForExhibitionStatus(booking.exhibition.status)) {
      return { kind: "exhibition_unavailable" as const, status: booking.exhibition.status };
    }
    if (booking.paymentStatus !== "paid") return { kind: "payment_invalid" as const };

    const alreadyCheckedIn = booking.checkInStatus;
    if (alreadyCheckedIn && !parsed.data.force) {
      return { kind: "already_checked_in" as const, lastCheckIn: booking.checkIns[0] ?? null };
    }

    if (alreadyCheckedIn && parsed.data.force && !isPlatformAdmin(req.user!)) {
      const membership = await tx.organizerMembership.findFirst({
        where: {
          organizerId: exhibition.organizerId,
          userId: req.user!.id,
          status: "active",
          organizer: { suspended: false },
        },
        select: { role: true },
      });
      if (!membership || !can(organizerRoleToRole(membership.role), "checkin:override")) {
        return { kind: "override_forbidden" as const };
      }
    }

    // The organizer and Exhibition locks remain held through the conditional
    // state transition and CheckIn insert. The conditional update is retained
    // as a second line of defense against duplicate scans from other paths.
    if (!alreadyCheckedIn) {
      const claimed = await tx.ticketBooking.updateMany({
        where: { id: booking.id, exhibitionId: exhibition.id, checkInStatus: false },
        data: { checkInStatus: true, checkInTime: new Date() },
      });
      if (claimed.count === 0) return { kind: "race_already_checked_in" as const };
    }

    const checkIn = await tx.checkIn.create({
      data: {
        ticketBookingId: booking.id,
        scannedByUserId: req.user!.id,
        method: "qr",
        isOverride: alreadyCheckedIn,
      },
    });
    const updatedBooking = await tx.ticketBooking.findUniqueOrThrow({ where: { id: booking.id } });
    return { kind: "checked_in" as const, booking: updatedBooking, checkIn, wasOverride: alreadyCheckedIn };
  });

  if (!result || result.kind === "not_found") return res.status(404).json({ error: "Booking not found" });
  if (result.kind === "bad_request") return res.status(400).json({ error: result.error });
  if (result.kind === "exhibition_unavailable") {
    return res.status(423).json({ error: `Check-in is unavailable while this exhibition is ${result.status}` });
  }
  if (result.kind === "payment_invalid") {
    return res.status(400).json({ error: "This ticket has not been paid for and cannot be checked in" });
  }
  if (result.kind === "already_checked_in") {
    return res.status(409).json({
      error: "This ticket has already been checked in",
      lastCheckIn: result.lastCheckIn,
    });
  }
  if (result.kind === "override_forbidden") {
    return res.status(403).json({ error: "Re-entry after a duplicate check-in requires owner/admin authorization" });
  }
  if (result.kind === "race_already_checked_in") {
    return res.status(409).json({ error: "This ticket was just checked in by another scan" });
  }

  return res.json({ booking: result.booking, checkIn: result.checkIn, wasOverride: result.wasOverride });
});

router.get("/tickets/:id/checkins", requireOrganizerAccess, async (req, res) => {
  const candidate = await prisma.ticketBooking.findUnique({
    where: { id: req.params.id },
    select: { exhibitionId: true },
  });
  if (!candidate) return res.status(404).json({ error: "Booking not found" });

  const checkIns = await withLockedExhibitionAccess(candidate.exhibitionId, req.user!, "scanner:use", async (tx, exhibition) => {
    const booking = await tx.ticketBooking.findFirst({
      where: { id: req.params.id, exhibitionId: exhibition.id },
      select: { id: true },
    });
    if (!booking) return null;
    return tx.checkIn.findMany({
      where: { ticketBookingId: booking.id },
      include: { scannedByUser: { select: { fullName: true, email: true } } },
      orderBy: { scannedAt: "desc" },
    });
  });
  if (!checkIns) return res.status(404).json({ error: "Booking not found" });
  return res.json({ checkIns });
});

router.get("/tickets", requireOrganizerAccess, async (req, res) => {
  const exhibitionId = req.query.exhibitionId as string | undefined;
  const organizerIds = await organizerIdsWithPermission(req.user!, "booking:view");
  const bookings = organizerIds.length
    ? await prisma.ticketBooking.findMany({
        where: {
          exhibition: { organizerId: { in: organizerIds }, OR: [{ eventId: null }, { event: { archivedAt: null } }] },
          ...(exhibitionId ? { exhibitionId } : {}),
        },
        include: { exhibition: true, ticketType: true },
        orderBy: { createdAt: "desc" },
      })
    : [];
  res.json({ bookings });
});

// -------- Stall bookings --------
//
// There is deliberately no direct "POST /stalls" here anymore. Stalls are
// rented by exhibitor businesses, not purchased by visitors — the old
// endpoint let any authenticated user claim any stall with freeform buyer
// text, bypassing organizer approval entirely (the "direct exhibitor to
// exhibition ownership" bug). A stall booking can now only be created via
// the exhibitor participation workflow (see exhibitorParticipations.ts:
// POST /api/exhibitor/participations/:id/stall, then .../payment), which
// requires an approved application first.

router.get("/stalls/mine", async (req, res) => {
  const bookings = await prisma.stallBooking.findMany({
    where: { buyerUserId: req.user!.id },
    include: { exhibition: true, stall: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ bookings });
});

router.get("/stalls", requireOrganizerAccess, async (req, res) => {
  const exhibitionId = req.query.exhibitionId as string | undefined;
  const organizerIds = await organizerIdsWithPermission(req.user!, "booking:view");
  const bookings = organizerIds.length
    ? await prisma.stallBooking.findMany({
        where: {
          exhibition: { organizerId: { in: organizerIds }, OR: [{ eventId: null }, { event: { archivedAt: null } }] },
          ...(exhibitionId ? { exhibitionId } : {}),
        },
        include: { exhibition: true, stall: true },
        orderBy: { createdAt: "desc" },
      })
    : [];
  res.json({ bookings });
});

export default router;
