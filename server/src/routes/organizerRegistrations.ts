import { Router } from "express";
import { Prisma } from "@prisma/client";
import type { EventRegistration } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { optionalPhone } from "../lib/phone";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { organizerIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { profileMutationRateLimit } from "../middleware/rateLimit";
import { enqueueRegistrationNotification } from "../lib/registrationNotificationService";
import { buildRegistrationsCsv, MAX_EXPORT_ROWS } from "../lib/registrationCsv";
import { promoteWaitlist } from "../lib/registrationWaitlist";
import { nextRunAfter, sendScheduledReport } from "../lib/registrationReports";
import { eventHasEnded } from "../lib/eventLifecycle";

const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const settingsSchema = z.object({
  enabled: z.boolean(),
  capacity: z.number().int().min(1).nullable(),
  requiresApproval: z.boolean(),
  waitlistEnabled: z.boolean().optional(),
});

async function loadEvent(eventId: string, req: import("express").Request, permission: "registration:view" | "registration:manage") {
  const organizerIds = await organizerIdsWithPermission(req.user!, permission);
  if (organizerIds.length === 0) return null;
  const event = await prisma.event.findFirst({
    where: { id: eventId, organizerId: { in: organizerIds } },
    select: { id: true, organizerId: true, title: true, archivedAt: true, moduleEnablements: { where: { moduleType: "REGISTRATION", enabled: true }, select: { id: true } } },
  });
  return event && event.moduleEnablements.length > 0 ? event : null;
}

router.get("/settings/:eventId", async (req, res) => {
  const event = await loadEvent(req.params.eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot expose registration settings" });
  const settings = await prisma.eventRegistrationSettings.findUnique({ where: { eventId: event.id } });
  return res.json({
    settings: settings ?? { eventId: event.id, enabled: true, capacity: null, requiresApproval: false, waitlistEnabled: false },
  });
});

router.put("/settings/:eventId", profileMutationRateLimit, async (req, res) => {
  const event = await loadEvent(req.params.eventId, req, "registration:manage");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot change registration settings" });

  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const settings = await prisma.eventRegistrationSettings.upsert({
    where: { eventId: event.id },
    update: parsed.data,
    create: { eventId: event.id, ...parsed.data },
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: "eventRegistration.settingsUpdated",
    entityType: "EventRegistrationSettings",
    entityId: settings.id,
    metadata: { eventId: event.id, ...parsed.data },
  });

  // Raising the capacity (or removing it) can open seats for people already waiting.
  const promoted = await promoteWaitlist(event.id, req.user!.id).catch(() => []);

  return res.json({ settings, promotedFromWaitlist: promoted.length });
});

const listSchema = z.object({
  eventId: z.string().uuid(),
  status: z.enum(["PENDING", "CONFIRMED", "CANCELLED", "WAITLISTED"]).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

function registrationWhere(eventId: string, status?: "PENDING" | "CONFIRMED" | "CANCELLED" | "WAITLISTED", search?: string) {
  return {
    eventId,
    ...(status ? { status } : {}),
    ...(search ? {
      OR: [
        { fullName: { contains: search, mode: "insensitive" as const } },
        { email: { contains: search, mode: "insensitive" as const } },
        { companyName: { contains: search, mode: "insensitive" as const } },
      ],
    } : {}),
  };
}

const exportSchema = listSchema.omit({ page: true, limit: true });

router.get("/export", async (req, res) => {
  const parsed = exportSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, status, search } = parsed.data;

  const event = await loadEvent(eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot expose registrations" });

  const where = registrationWhere(eventId, status, search);
  const count = await prisma.eventRegistration.count({ where });
  if (count > MAX_EXPORT_ROWS) {
    return res.status(413).json({ error: `Export is limited to ${MAX_EXPORT_ROWS.toLocaleString("en-US")} registrations. Apply filters and try again.` });
  }

  const { csv, count: exported } = await buildRegistrationsCsv(where);

  await logAudit({
    actorUserId: req.user!.id,
    action: "eventRegistration.exported",
    entityType: "Event",
    entityId: event.id,
    metadata: { eventId: event.id, count: exported, status: status ?? null, search: search ?? null },
  });

  const slug = event.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 50) || "event";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="registrations-${slug}-${new Date().toISOString().slice(0, 10)}.csv"`);
  return res.send(csv);
});

const reportScheduleSchema = z.object({
  frequency: z.enum(["DAILY", "WEEKLY"]),
  enabled: z.boolean().default(true),
});

const scheduleView = (schedule: { frequency: string; enabled: boolean; nextRunAt: Date; lastSentAt: Date | null; lastError: string | null }) => ({
  frequency: schedule.frequency, enabled: schedule.enabled, nextRunAt: schedule.nextRunAt, lastSentAt: schedule.lastSentAt, lastError: schedule.lastError,
});

/** The signed-in organizer's own emailed-report schedule for an event (reports go to their own account only). */
router.get("/report-schedule/:eventId", async (req, res) => {
  const event = await loadEvent(req.params.eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  const schedule = await prisma.eventRegistrationReportSchedule.findUnique({ where: { eventId_userId: { eventId: event.id, userId: req.user!.id } } });
  return res.json({ schedule: schedule ? scheduleView(schedule) : null });
});

router.put("/report-schedule/:eventId", profileMutationRateLimit, async (req, res) => {
  const parsed = reportScheduleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const event = await loadEvent(req.params.eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot send reports" });
  const dates = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { status: true, startDate: true, endDate: true } });
  if (eventHasEnded(dates)) return res.status(409).json({ error: "This event has ended, so there is nothing left to report on" });

  const { frequency, enabled } = parsed.data;
  const nextRunAt = nextRunAfter(new Date(), frequency);
  const schedule = await prisma.eventRegistrationReportSchedule.upsert({
    where: { eventId_userId: { eventId: event.id, userId: req.user!.id } },
    update: { frequency, enabled, nextRunAt, lastError: null },
    create: { eventId: event.id, userId: req.user!.id, frequency, enabled, nextRunAt },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "eventRegistration.reportScheduleUpdated",
    entityType: "Event",
    entityId: event.id,
    metadata: { eventId: event.id, frequency, enabled },
  });
  return res.json({ schedule: scheduleView(schedule) });
});

router.delete("/report-schedule/:eventId", profileMutationRateLimit, async (req, res) => {
  const event = await loadEvent(req.params.eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  const removed = await prisma.eventRegistrationReportSchedule.deleteMany({ where: { eventId: event.id, userId: req.user!.id } });
  if (removed.count > 0) {
    await logAudit({ actorUserId: req.user!.id, action: "eventRegistration.reportScheduleRemoved", entityType: "Event", entityId: event.id, metadata: { eventId: event.id } });
  }
  return res.json({ ok: true });
});

/** Email the report to the signed-in organizer immediately, using their saved schedule. */
router.post("/report-schedule/:eventId/send-now", profileMutationRateLimit, async (req, res) => {
  const event = await loadEvent(req.params.eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  const schedule = await prisma.eventRegistrationReportSchedule.findUnique({ where: { eventId_userId: { eventId: event.id, userId: req.user!.id } } });
  if (!schedule) return res.status(404).json({ error: "Set up a report schedule first" });
  const outcome = await sendScheduledReport(schedule.id);
  if (!outcome.ok) return res.status(outcome.disabled ? 409 : 502).json({ error: outcome.reason });
  return res.json({ ok: true, count: outcome.count });
});

router.get("/analytics/:eventId", async (req, res) => {
  const event = await loadEvent(req.params.eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot expose registration analytics" });

  const [counts, settings] = await Promise.all([
    prisma.eventRegistration.groupBy({
      by: ["status"],
      where: { eventId: event.id },
      _count: { _all: true },
    }),
    prisma.eventRegistrationSettings.findUnique({ where: { eventId: event.id } }),
  ]);

  // Funnel: how many active registrations went on to buy a ticket and then actually arrive.
  // A registration is linked to its purchase through the ticket reservation it created.
  const activeRegistrations = { eventId: event.id, status: { in: ["PENDING", "CONFIRMED"] as Array<"PENDING" | "CONFIRMED"> } };
  const [ticketed, checkedIn, sourceRows] = await Promise.all([
    prisma.eventRegistration.count({
      where: { ...activeRegistrations, eventTicketReservations: { some: { order: { is: { status: "PAID" } } } } },
    }),
    prisma.eventRegistration.count({
      where: {
        ...activeRegistrations,
        eventTicketReservations: { some: { order: { is: { status: "PAID", tickets: { some: { checkedInAt: { not: null } } } } } } },
      },
    }),
    prisma.eventRegistration.groupBy({ by: ["source"], where: { eventId: event.id }, _count: { _all: true } }),
  ]);

  const total = counts.reduce((sum, row) => sum + row._count._all, 0);
  const pending = counts.find((row) => row.status === "PENDING")?._count._all ?? 0;
  const confirmed = counts.find((row) => row.status === "CONFIRMED")?._count._all ?? 0;
  const cancelled = counts.find((row) => row.status === "CANCELLED")?._count._all ?? 0;
  const waitlisted = counts.find((row) => row.status === "WAITLISTED")?._count._all ?? 0;
  const capacity = settings?.capacity ?? null;
  const capacityUsed = pending + confirmed;

  const trendRows = await prisma.$queryRaw<Array<{ day: Date; count: bigint }>>`
    SELECT DATE_TRUNC('day', "registeredAt") AS day, COUNT(*)::bigint AS count
    FROM "event_registrations"
    WHERE "eventId" = ${event.id}
      AND "registeredAt" >= NOW() - INTERVAL '29 days'
    GROUP BY DATE_TRUNC('day', "registeredAt")
    ORDER BY day ASC
  `;

  const trendMap = new Map(
    trendRows.map((row) => [row.day.toISOString().slice(0, 10), Number(row.count)]),
  );
  const trend = Array.from({ length: 30 }, (_, index) => {
    const date = new Date();
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() - (29 - index));
    const day = date.toISOString().slice(0, 10);
    return { date: day, registrations: trendMap.get(day) ?? 0 };
  });

  return res.json({
    event: { id: event.id, title: event.title },
    totals: { total, pending, confirmed, cancelled, waitlisted },
    capacity: {
      configured: capacity,
      utilization: capacity === null ? null : Number(((capacityUsed / capacity) * 100).toFixed(2)),
    },
    approvalRate: total === 0 ? 0 : Number(((confirmed / total) * 100).toFixed(2)),
    funnel: {
      registered: pending + confirmed,
      confirmed,
      ticketed,
      checkedIn,
    },
    bySource: (["PUBLIC", "ORGANIZER", "ADMIN"] as const).map((source) => ({
      source,
      count: sourceRows.find((row) => row.source === source)?._count._all ?? 0,
    })),
    trend,
  });
});

router.get("/", async (req, res) => {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, status, search, page, limit } = parsed.data;

  const event = await loadEvent(eventId, req, "registration:view");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot expose registrations" });

  const where = registrationWhere(eventId, status, search);

  const [registrations, total] = await Promise.all([
    prisma.eventRegistration.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: { organizerNote: { select: { note: true, updatedAt: true } } },
    }),
    prisma.eventRegistration.count({ where }),
  ]);

  return res.json({ registrations, total, page, pageSize: limit });
});

const statusSchema = z.object({
  status: z.enum(["CONFIRMED", "CANCELLED"]),
  cancellationReason: z.string().trim().max(500).optional(),
});

type TransitionEvent = { id: string; title: string };
type TransitionRegistration = { id: string; status: "PENDING" | "CONFIRMED" | "CANCELLED" | "WAITLISTED" };
type TransitionResult =
  | { ok: true; registration: EventRegistration }
  | { ok: false; message: string };

const STATUS_CHANGED_MESSAGE = "Registration status changed; refresh and try again";
const WAITLISTED_MESSAGE = "Waitlisted registrations are promoted automatically when a seat opens";
const CAPACITY_FULL_MESSAGE = "Registration capacity is already full";

/**
 * Cancel one registration. Shared by the single and bulk routes so both apply
 * identical rules, audit entries and notifications.
 */
async function cancelRegistration(
  event: TransitionEvent,
  registration: TransitionRegistration,
  actorUserId: string,
  reason?: string,
): Promise<TransitionResult> {
  // Compare-and-set the status observed by the caller. If a concurrent confirmation
  // or cancellation changed it first, never overwrite that newer transition.
  const transition = await prisma.eventRegistration.updateMany({
    where: { id: registration.id, status: registration.status },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancellationReason: reason || "Cancelled by organizer",
    },
  });
  if (transition.count !== 1) return { ok: false, message: STATUS_CHANGED_MESSAGE };

  const updated = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: registration.id } });
  // The freed seat (if the row held one) goes to the next person on the waitlist.
  await promoteWaitlist(event.id, actorUserId).catch(() => undefined);
  await logAudit({
    actorUserId,
    action: "eventRegistration.cancelled",
    entityType: "EventRegistration",
    entityId: updated.id,
    metadata: { eventId: event.id },
  });
  if (updated.userId) {
    void enqueueRegistrationNotification({
      type: "REGISTRATION_CANCELLED",
      registrationId: updated.id,
      userId: updated.userId,
      eventId: event.id,
      eventTitle: event.title,
      status: updated.status,
      cancellationReason: updated.cancellationReason,
      actorUserId,
    }).catch(() => undefined);
  }
  return { ok: true, registration: updated };
}

/** Confirm one PENDING registration without ever exceeding the event capacity. */
async function confirmRegistration(
  event: TransitionEvent,
  registration: TransitionRegistration,
  actorUserId: string,
): Promise<TransitionResult> {
  if (registration.status === "WAITLISTED") return { ok: false, message: WAITLISTED_MESSAGE };
  const updated = await prisma.$transaction(async (tx) => {
    await tx.eventRegistrationSettings.upsert({
      where: { eventId: event.id },
      update: {},
      create: { eventId: event.id },
    });
    await tx.$queryRaw(Prisma.sql`SELECT id FROM event_registration_settings WHERE "eventId" = ${event.id} FOR UPDATE`);
    const settings = await tx.eventRegistrationSettings.findUniqueOrThrow({ where: { eventId: event.id } });

    if (settings.capacity !== null) {
      // PENDING registrations reserve capacity. When confirming this registration,
      // exclude the current PENDING row because its reserved slot is being converted
      // to CONFIRMED rather than consuming an additional slot.
      const used = await tx.eventRegistration.count({
        where: {
          eventId: event.id,
          id: { not: registration.id },
          status: { in: ["PENDING", "CONFIRMED"] },
        },
      });
      if (used >= settings.capacity) {
        throw new Error("REGISTRATION_CAPACITY_FULL");
      }
    }

    // Only a still-pending row can be confirmed. The conditional write closes
    // the read-then-write race with cancellation and other status transitions.
    const transition = await tx.eventRegistration.updateMany({
      where: { id: registration.id, status: "PENDING" },
      data: { status: "CONFIRMED", confirmedAt: new Date(), cancelledAt: null, cancellationReason: null },
    });
    if (transition.count !== 1) return { statusChanged: true as const };
    return tx.eventRegistration.findUniqueOrThrow({ where: { id: registration.id } });
  }).catch((error) => {
    if (error instanceof Error && error.message === "REGISTRATION_CAPACITY_FULL") return null;
    throw error;
  });

  if (!updated) return { ok: false, message: CAPACITY_FULL_MESSAGE };
  if ("statusChanged" in updated) return { ok: false, message: STATUS_CHANGED_MESSAGE };

  await logAudit({
    actorUserId,
    action: "eventRegistration.confirmed",
    entityType: "EventRegistration",
    entityId: updated.id,
    metadata: { eventId: event.id },
  });
  if (updated.userId) {
    void enqueueRegistrationNotification({
      type: "REGISTRATION_CONFIRMED",
      registrationId: updated.id,
      userId: updated.userId,
      eventId: event.id,
      eventTitle: event.title,
      status: updated.status,
      actorUserId,
    }).catch(() => undefined);
  }
  return { ok: true, registration: updated };
}

router.patch("/:id/status", profileMutationRateLimit, async (req, res) => {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const registration = await prisma.eventRegistration.findUnique({
    where: { id: req.params.id },
    select: { id: true, eventId: true, status: true, fullName: true, userId: true, email: true },
  });
  if (!registration) return res.status(404).json({ error: "Registration not found" });

  const event = await loadEvent(registration.eventId, req, "registration:manage");
  if (!event) return res.status(404).json({ error: "Registration not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot change registrations" });

  if (registration.status === "CANCELLED") return res.status(409).json({ error: "Cancelled registrations cannot be changed" });
  if (registration.status === parsed.data.status) return res.json({ registration });

  const result = parsed.data.status === "CANCELLED"
    ? await cancelRegistration(event, registration, req.user!.id, parsed.data.cancellationReason)
    : await confirmRegistration(event, registration, req.user!.id);
  if (!result.ok) return res.status(409).json({ error: result.message });
  return res.json({ registration: result.registration });
});

const addAttendeeSchema = z.object({
  eventId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  phone: optionalPhone,
  companyName: z.string().trim().max(160).optional(),
});

/**
 * Add an attendee by hand (walk-ins, VIPs, phone bookings). The registration is
 * confirmed immediately, counts against capacity like any other, and is marked
 * source ORGANIZER. Consent is not claimed on the person's behalf: the row keeps
 * consentAccepted=false and records who added it.
 */
router.post("/", profileMutationRateLimit, async (req, res) => {
  const parsed = addAttendeeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, fullName, email, phone, companyName } = parsed.data;

  const event = await loadEvent(eventId, req, "registration:manage");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot change registrations" });

  // If this email already belongs to an account, link it so the person can see
  // the registration and book tickets. Otherwise it stays a plain attendee record.
  const account = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });

  const outcome = await prisma.$transaction(async (tx) => {
    await tx.eventRegistrationSettings.upsert({ where: { eventId: event.id }, update: {}, create: { eventId: event.id } });
    await tx.$queryRaw(Prisma.sql`SELECT id FROM event_registration_settings WHERE "eventId" = ${event.id} FOR UPDATE`);
    const settings = await tx.eventRegistrationSettings.findUniqueOrThrow({ where: { eventId: event.id } });

    const existing = await tx.eventRegistration.findUnique({ where: { eventId_email: { eventId: event.id, email } } });
    if (existing) return { error: existing.status === "CANCELLED"
      ? "This person's earlier registration was cancelled. They can register again themselves."
      : "This email is already registered for this event." } as const;

    let userId: string | null = null;
    if (account) {
      const accountRegistration = await tx.eventRegistration.findUnique({ where: { eventId_userId: { eventId: event.id, userId: account.id } } });
      userId = accountRegistration ? null : account.id;
    }

    if (settings.capacity !== null) {
      const used = await tx.eventRegistration.count({ where: { eventId: event.id, status: { in: ["PENDING", "CONFIRMED"] } } });
      if (used >= settings.capacity) return { error: CAPACITY_FULL_MESSAGE } as const;
    }

    const registration = await tx.eventRegistration.create({
      data: {
        eventId: event.id,
        userId,
        fullName,
        email,
        phone: phone || null,
        companyName: companyName || null,
        status: "CONFIRMED",
        source: "ORGANIZER",
        consentAccepted: false,
        confirmedAt: new Date(),
        metadata: { addedByUserId: req.user!.id },
      },
    });
    return { registration } as const;
  });

  if ("error" in outcome) return res.status(409).json({ error: outcome.error });

  await logAudit({
    actorUserId: req.user!.id,
    action: "eventRegistration.addedByOrganizer",
    entityType: "EventRegistration",
    entityId: outcome.registration.id,
    metadata: { eventId: event.id, linkedToAccount: Boolean(outcome.registration.userId) },
  });

  if (outcome.registration.userId) {
    void enqueueRegistrationNotification({
      type: "REGISTRATION_CONFIRMED",
      registrationId: outcome.registration.id,
      userId: outcome.registration.userId,
      eventId: event.id,
      eventTitle: event.title,
      status: outcome.registration.status,
      actorUserId: req.user!.id,
    }).catch(() => undefined);
  }

  return res.status(201).json({ registration: outcome.registration });
});

const noteSchema = z.object({ note: z.string().trim().max(1000) });

/** Set, change or (with an empty note) remove the organizer's private note on a registration. */
router.put("/:id/note", profileMutationRateLimit, async (req, res) => {
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const registration = await prisma.eventRegistration.findUnique({ where: { id: req.params.id }, select: { id: true, eventId: true } });
  if (!registration) return res.status(404).json({ error: "Registration not found" });
  const event = await loadEvent(registration.eventId, req, "registration:manage");
  if (!event) return res.status(404).json({ error: "Registration not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot change registrations" });

  if (!parsed.data.note) {
    await prisma.eventRegistrationNote.deleteMany({ where: { registrationId: registration.id } });
  } else {
    await prisma.eventRegistrationNote.upsert({
      where: { registrationId: registration.id },
      update: { note: parsed.data.note, updatedByUserId: req.user!.id },
      create: { registrationId: registration.id, note: parsed.data.note, updatedByUserId: req.user!.id },
    });
  }
  await logAudit({
    actorUserId: req.user!.id,
    action: "eventRegistration.noteUpdated",
    entityType: "EventRegistration",
    entityId: registration.id,
    metadata: { eventId: event.id, removed: !parsed.data.note },
  });
  return res.json({ note: parsed.data.note || null });
});

const MAX_BULK_REGISTRATIONS = 100;
const bulkStatusSchema = z.object({
  eventId: z.string().uuid(),
  ids: z.array(z.string().uuid()).min(1).max(MAX_BULK_REGISTRATIONS),
  status: z.enum(["CONFIRMED", "CANCELLED"]),
  cancellationReason: z.string().trim().max(500).optional(),
});

type BulkOutcome = { id: string; outcome: "updated" | "skipped" | "failed"; message?: string };

/**
 * Approve or cancel many registrations of one event. Each row is applied
 * independently through the same helpers as the single-row route, so a row that
 * cannot change (capacity full, already cancelled, ...) never blocks the others.
 */
router.post("/bulk-status", profileMutationRateLimit, async (req, res) => {
  const parsed = bulkStatusSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, status, cancellationReason } = parsed.data;
  const ids = [...new Set(parsed.data.ids)];

  const event = await loadEvent(eventId, req, "registration:manage");
  if (!event) return res.status(404).json({ error: "Event not found" });
  if (event.archivedAt) return res.status(409).json({ error: "Archived events cannot change registrations" });

  // Scoping the lookup to the authorized event means a registration id that
  // belongs to another organizer's event is reported as not found, never changed.
  const rows = await prisma.eventRegistration.findMany({
    where: { id: { in: ids }, eventId: event.id },
    select: { id: true, status: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  const results: BulkOutcome[] = [];
  for (const id of ids) {
    const registration = byId.get(id);
    if (!registration) {
      results.push({ id, outcome: "failed", message: "Registration not found" });
      continue;
    }
    if (registration.status === "CANCELLED") {
      results.push({ id, outcome: "skipped", message: "Already cancelled" });
      continue;
    }
    if (registration.status === status) {
      results.push({ id, outcome: "skipped", message: status === "CONFIRMED" ? "Already confirmed" : "Already cancelled" });
      continue;
    }
    try {
      const result = status === "CANCELLED"
        ? await cancelRegistration(event, registration, req.user!.id, cancellationReason)
        : await confirmRegistration(event, registration, req.user!.id);
      results.push(result.ok ? { id, outcome: "updated" } : { id, outcome: "failed", message: result.message });
    } catch {
      results.push({ id, outcome: "failed", message: "Unexpected error; try again" });
    }
  }

  const summary = {
    updated: results.filter((r) => r.outcome === "updated").length,
    skipped: results.filter((r) => r.outcome === "skipped").length,
    failed: results.filter((r) => r.outcome === "failed").length,
  };
  await logAudit({
    actorUserId: req.user!.id,
    action: "eventRegistration.bulkStatusUpdated",
    entityType: "Event",
    entityId: event.id,
    metadata: { eventId: event.id, status, requested: ids.length, ...summary },
  });

  return res.json({ results, summary });
});

export default router;
