import { Router } from "express";
import { eventHasEnded } from "../lib/eventLifecycle";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { optionalPhone } from "../lib/phone";
import { requireAuth } from "../middleware/auth";
import { profileMutationRateLimit, registrationCreationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { enqueueRegistrationNotification } from "../lib/registrationNotificationService";
import { canReplayRegistration } from "../lib/registrationIdempotency";
import { promoteWaitlist } from "../lib/registrationWaitlist";

const router = Router();

const createRegistrationSchema = z.object({
  eventId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  phone: optionalPhone,
  companyName: z.string().trim().max(160).optional(),
  consentAccepted: z.literal(true),
});

// Registering for an event needs an account, like buying a ticket: the web app shows a login popup first.
router.post("/", registrationCreationRateLimit, requireAuth, async (req, res) => {
  const parsed = createRegistrationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const idempotencyKey = String(req.get("Idempotency-Key") ?? "").trim() || null;
  if (idempotencyKey && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return res.status(400).json({ error: "Idempotency-Key must be a UUID v4" });
  }

  const event = await prisma.event.findFirst({
    where: {
      id: parsed.data.eventId,
      status: "PUBLISHED",
      visibility: "public",
      archivedAt: null,
    },
    select: {
      id: true,
      organizerId: true,
      title: true,
      startDate: true,
      endDate: true,
      registrationSettings: true,
      moduleEnablements: { where: { moduleType: "REGISTRATION", enabled: true }, select: { id: true } },
    },
  });
  if (!event) return res.status(404).json({ error: "Event not found or registration is not available" });
  if (event.moduleEnablements.length === 0) return res.status(409).json({ error: "Registration is not enabled for this event" });

  if (eventHasEnded(event)) {
    return res.status(409).json({ error: "This event has ended, so registration is closed" });
  }

  if (event.registrationSettings?.enabled === false) {
    return res.status(409).json({ error: "Registration is currently closed for this event" });
  }

  if (idempotencyKey) {
    const existingByKey = await prisma.eventRegistration.findUnique({
      where: { eventId_idempotencyKey: { eventId: event.id, idempotencyKey } },
    });
    if (existingByKey) {
      const samePayload =
        existingByKey.fullName === parsed.data.fullName &&
        existingByKey.email === parsed.data.email &&
        existingByKey.phone === (parsed.data.phone || null) &&
        existingByKey.companyName === (parsed.data.companyName || null) &&
        existingByKey.consentAccepted === parsed.data.consentAccepted;
      if (!canReplayRegistration(existingByKey.userId, req.user?.id ?? null) || !samePayload) {
        // Idempotency keys are bearer secrets. Require both caller identity
        // (when authenticated) and an exact normalized payload match before
        // returning the existing registration, preventing key reuse from
        // exposing another registration's personal data.
        return res.status(409).json({ error: "Idempotency key has already been used for this event" });
      }
      return res.status(200).json({ registration: existingByKey, idempotentReplay: true });
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // A per-event settings row is the serialization point for capacity.
      // Every public registration locks the same row before counting seats,
      // so concurrent requests cannot both consume the last slot.
      await tx.eventRegistrationSettings.upsert({
        where: { eventId: event.id },
        update: {},
        create: { eventId: event.id },
      });
      await tx.$queryRaw(Prisma.sql`SELECT id FROM event_registration_settings WHERE "eventId" = ${event.id} FOR UPDATE`);

      const settings = await tx.eventRegistrationSettings.findUniqueOrThrow({ where: { eventId: event.id } });

      const existingByEmail = await tx.eventRegistration.findUnique({
        where: { eventId_email: { eventId: event.id, email: parsed.data.email } },
      });
      const existingByUser = req.user
        ? await tx.eventRegistration.findUnique({
            where: { eventId_userId: { eventId: event.id, userId: req.user.id } },
          })
        : null;

      const activeByEmail = existingByEmail && existingByEmail.status !== "CANCELLED" ? existingByEmail : null;
      const activeByUser = existingByUser && existingByUser.status !== "CANCELLED" ? existingByUser : null;

      if (activeByEmail) {
        const error = new Error("An active registration already exists for this email");
        error.name = "DUPLICATE_EMAIL";
        throw error;
      }

      if (activeByUser) {
        const error = new Error("This account is already registered for this event");
        error.name = "DUPLICATE_USER";
        throw error;
      }

      // Cancellation is a terminal state for the current registration attempt,
      // but the attendee may explicitly register again. We reuse the cancelled
      // row so the existing event/email and event/user uniqueness guarantees stay
      // intact while audit history records the cancellation and re-registration.
      const cancelledByEmail = existingByEmail?.status === "CANCELLED" ? existingByEmail : null;
      const cancelledByUser = existingByUser?.status === "CANCELLED" ? existingByUser : null;
      const reactivationCandidate = cancelledByEmail ?? cancelledByUser;

      if (cancelledByEmail && cancelledByUser && cancelledByEmail.id !== cancelledByUser.id) {
        const error = new Error("This account or email has an existing cancelled registration that cannot be reactivated automatically");
        error.name = "DUPLICATE_CANCELLED_REGISTRATION";
        throw error;
      }

      if (cancelledByEmail && cancelledByEmail.userId && cancelledByEmail.userId !== req.user?.id) {
        const error = new Error("An existing cancelled registration already belongs to another account");
        error.name = "DUPLICATE_EMAIL";
        throw error;
      }

      if (cancelledByUser && cancelledByUser.email !== parsed.data.email) {
        const emailOwner = await tx.eventRegistration.findUnique({
          where: { eventId_email: { eventId: event.id, email: parsed.data.email } },
        });
        if (emailOwner && emailOwner.id !== cancelledByUser.id) {
          const error = new Error("An existing registration already uses this email");
          error.name = "DUPLICATE_EMAIL";
          throw error;
        }
      }

      let atCapacity = false;
      if (settings.capacity !== null) {
        const used = await tx.eventRegistration.count({
          where: {
            eventId: event.id,
            status: { in: ["PENDING", "CONFIRMED"] },
          },
        });
        atCapacity = used >= settings.capacity;
        if (atCapacity && !settings.waitlistEnabled) {
          const error = new Error("Registration capacity has been reached");
          error.name = "CAPACITY_REACHED";
          throw error;
        }
      }

      // Past capacity with the waitlist on, the person queues instead of being turned away.
      // Waitlisted rows do not use a seat; they are promoted in order as seats free up.
      const status = atCapacity ? "WAITLISTED" : settings.requiresApproval ? "PENDING" : "CONFIRMED";
      if (reactivationCandidate) {
        const registration = await tx.eventRegistration.update({
          where: { id: reactivationCandidate.id },
          data: {
            userId: req.user?.id ?? reactivationCandidate.userId,
            fullName: parsed.data.fullName,
            email: parsed.data.email,
            phone: parsed.data.phone || null,
            companyName: parsed.data.companyName || null,
            consentAccepted: true,
            status,
            source: "PUBLIC",
            registeredAt: new Date(),
            confirmedAt: status === "CONFIRMED" ? new Date() : null,
            cancelledAt: null,
            cancellationReason: null,
            idempotencyKey,
          },
        });
        return { registration, reactivated: true };
      }

      const registration = await tx.eventRegistration.create({
        data: {
          eventId: event.id,
          userId: req.user?.id,
          fullName: parsed.data.fullName,
          email: parsed.data.email,
          phone: parsed.data.phone || null,
          companyName: parsed.data.companyName || null,
          consentAccepted: true,
          status,
          source: "PUBLIC",
          confirmedAt: status === "CONFIRMED" ? new Date() : null,
          idempotencyKey,
        },
      });
      return { registration, reactivated: false };
    });

    await logAudit({
      actorUserId: req.user?.id ?? null,
      action: result.reactivated ? "eventRegistration.reactivated" : "eventRegistration.created",
      entityType: "EventRegistration",
      entityId: result.registration.id,
      metadata: {
        eventId: event.id,
        status: result.registration.status,
        source: "PUBLIC",
        reactivated: result.reactivated,
      },
    });

    if (result.registration.userId) {
      void enqueueRegistrationNotification({
        type: "REGISTRATION_SUBMITTED",
        registrationId: result.registration.id,
        userId: result.registration.userId,
        eventId: event.id,
        eventTitle: event.title,
        status: result.registration.status,
        reactivated: result.reactivated,
        actorUserId: req.user?.id ?? null,
      }).catch(() => undefined);
      if (result.registration.status === "CONFIRMED") {
        void enqueueRegistrationNotification({
          type: "REGISTRATION_CONFIRMED",
          registrationId: result.registration.id,
          userId: result.registration.userId,
          eventId: event.id,
          eventTitle: event.title,
          status: result.registration.status,
          reactivated: result.reactivated,
          actorUserId: req.user?.id ?? null,
        }).catch(() => undefined);
      }
    }
    return res.status(201).json({ registration: result.registration, reactivated: result.reactivated });
  } catch (error) {
    if (error instanceof Error) {
      if (
        error.name === "DUPLICATE_EMAIL" ||
        error.name === "DUPLICATE_USER" ||
        error.name === "DUPLICATE_CANCELLED_REGISTRATION"
      ) return res.status(409).json({ error: error.message });
      if (error.name === "CAPACITY_REACHED") return res.status(409).json({ error: error.message });
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && idempotencyKey) {
        return res.status(409).json({ error: "Idempotency key has already been used for this event" });
      }
      if (error.name === "PrismaClientKnownRequestError") return res.status(409).json({ error: "Registration could not be created because it conflicts with an existing registration" });
    }
    throw error;
  }
});

/** The signed-in person's own registrations, newest first. */
router.get("/mine", requireAuth, async (req, res) => {
  const registrations = await prisma.eventRegistration.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true, status: true, registeredAt: true, confirmedAt: true, cancelledAt: true,
      event: { select: { id: true, title: true, startDate: true, endDate: true, venue: true, city: true, archivedAt: true, attendanceMode: true, onlineJoinUrl: true } },
    },
  });
  return res.json({ registrations: registrations.filter((row) => !row.event.archivedAt).map(({ event, ...row }) => ({
    ...row,
    // The join link is for a confirmed seat at an online or hybrid event; pending, waitlisted and cancelled ones do not get it.
    event: {
      id: event.id, title: event.title, startDate: event.startDate, endDate: event.endDate, venue: event.venue, city: event.city,
      onlineJoinUrl: row.status === "CONFIRMED" && event.attendanceMode !== "IN_PERSON" ? event.onlineJoinUrl : null,
    },
  })) });
});

/**
 * Let an attendee cancel their own registration. Refused once the event has ended
 * and while they still hold a paid ticket for it (that is cancelled and refunded
 * through the ticket order, not by dropping the registration underneath it).
 */
router.post("/:id/cancel", profileMutationRateLimit, requireAuth, async (req, res) => {
  const registration = await prisma.eventRegistration.findUnique({
    where: { id: req.params.id },
    select: {
      id: true, userId: true, status: true, eventId: true,
      event: { select: { id: true, status: true, startDate: true, endDate: true } },
    },
  });
  // Someone else's registration looks exactly like a missing one.
  if (!registration || registration.userId !== req.user!.id) return res.status(404).json({ error: "Registration not found" });
  if (registration.status === "CANCELLED") return res.status(409).json({ error: "This registration is already cancelled" });
  if (eventHasEnded(registration.event)) return res.status(409).json({ error: "This event has ended, so the registration can no longer be changed" });

  const paidTickets = await prisma.eventTicketReservation.count({
    where: { eventRegistrationId: registration.id, order: { is: { status: "PAID" } } },
  });
  if (paidTickets > 0) {
    return res.status(409).json({ error: "You have a ticket for this event. Cancel the ticket order first, then cancel the registration." });
  }

  const transition = await prisma.eventRegistration.updateMany({
    where: { id: registration.id, status: registration.status },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: "Cancelled by attendee" },
  });
  if (transition.count !== 1) return res.status(409).json({ error: "Registration status changed; refresh and try again" });

  await logAudit({
    actorUserId: req.user!.id,
    action: "eventRegistration.cancelledByAttendee",
    entityType: "EventRegistration",
    entityId: registration.id,
    metadata: { eventId: registration.eventId },
  });
  // A freed seat goes to the next person on the waitlist.
  await promoteWaitlist(registration.eventId, req.user!.id).catch(() => undefined);
  const updated = await prisma.eventRegistration.findUniqueOrThrow({
    where: { id: registration.id },
    select: { id: true, status: true, cancelledAt: true },
  });
  return res.json({ registration: updated });
});

export default router;
