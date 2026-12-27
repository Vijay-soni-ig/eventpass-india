import { randomUUID } from "crypto";
import type { Prisma, User } from "@prisma/client";
import path from "path";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { withLockedEventAccess } from "../lib/lockedEventAccess";
import { logAudit } from "../lib/audit";
import { enqueueNotificationIntent } from "../lib/notificationOutboxService";
import { countSeatsOfType, DEFAULT_GEOMETRY, expandSeatRows, MAX_SEATS_PER_EVENT, moveTicketSeat, nextSectionOrigin, seatHoldersOfEvent, seatHoldersOfType, organizerSeatLayout, seatLayoutForEvent, seatMapForEvent, SeatMoveError, type SeatPhoto } from "../lib/eventSeats";
import { eventTicketMutationRateLimit, seatMapMutationRateLimit, uploadRateLimit } from "../middleware/rateLimit";
import { fileUrl, handleUpload, uploadSeatingPlan, uploadSeatPhoto } from "../middleware/upload";
import { deleteStoredFile, privateStoredFileReference } from "../lib/storage";
import { countSaleAlertsWaiting } from "../lib/saleAlerts";

const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const ticketSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  price: z
    .number()
    .finite()
    .min(0)
    .max(99999999.99)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Price can have at most 2 decimal places"),
  currency: z.string().trim().length(3).transform((v) => v.toUpperCase()).default("INR"),
  capacity: z.number().int().min(1).max(100000000),
  maxPerOrder: z.number().int().min(1).max(100),
  maxPerAttendee: z.number().int().min(1).max(100).nullable().optional(),
  // Show "Filling fast" to visitors when this percent of the tickets or less is left. 0 turns the label off.
  lowStockPercent: z.number().int().min(0).max(50).default(20),
  saleStartsAt: z.string().datetime().nullable().optional(),
  saleEndsAt: z.string().datetime().nullable().optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).default("ACTIVE"),
  sortOrder: z.number().int().min(0).max(100000).default(0),
  // Where the ticket works inside the event, e.g. "Concert hall" and "Expo ground". Empty means everywhere.
  accessZones: z
    .array(z.string().trim().min(1, "A zone name can't be empty").max(40, "A zone name can be at most 40 characters"))
    .max(6, "At most 6 zones")
    .default([])
    .transform((zones) => zones.filter((zone, index) => zones.findIndex((other) => other.toLowerCase() === zone.toLowerCase()) === index)),
});

const listQuery = z.object({
  eventId: z.string().uuid(),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
});

type TicketEvent = {
  id: string;
  organizerId: string;
  status: string;
  moduleEnablements: Array<{ enabled: boolean }>;
};

type TicketEventAccessResult<T> =
  | { kind: "event_not_found" }
  | { kind: "module_disabled" }
  | { kind: "ok"; value: T };

/**
 * Ticket administration shares the Event -> ticket-type lock order used by
 * reservation creation. The organizer lock revalidates ticketType:manage
 * after membership changes; the Event lock serializes lifecycle/module
 * changes; the ticket-type lock serializes status, price, limits and capacity
 * changes with reservation creation.
 */
async function withTicketEventAccess<T>(
  eventId: string,
  user: User,
  work: (tx: Prisma.TransactionClient, event: TicketEvent) => Promise<T>,
  lockEventRow = true,
): Promise<TicketEventAccessResult<T> | null> {
  return withLockedEventAccess(eventId, user, "ticketType:manage", async (tx, scope) => {
    if (lockEventRow) {
      await tx.$queryRawUnsafe('SELECT "id" FROM "events" WHERE "id" = $1 FOR UPDATE', scope.id);
    }
    const event = await tx.event.findFirst({
      where: {
        id: scope.id,
        organizerId: scope.organizerId,
        archivedAt: null,
        exhibition: null,
      },
      select: {
        id: true,
        organizerId: true,
        status: true,
        moduleEnablements: {
          where: { moduleType: "TICKETING" },
          select: { enabled: true },
        },
      },
    });
    if (!event) return { kind: "event_not_found" } as const;
    if (event.moduleEnablements[0]?.enabled !== true) return { kind: "module_disabled" } as const;
    return { kind: "ok", value: await work(tx, event) } as const;
  });
}

const CLOSED_EVENT_STATUSES = ["CANCELLED", "COMPLETED"];
const CLOSED_EVENT_MESSAGE = "This event is cancelled or completed, so its tickets can no longer be changed";

/** Tickets refunded one by one: their order stays PAID, but they are no longer sold. */
function countRefundedSingly(tx: Prisma.TransactionClient, ticketTypeId: string) {
  return tx.eventTicket.count({ where: { eventTicketTypeId: ticketTypeId, status: "REFUNDED", eventTicketOrder: { status: "PAID" } } });
}

async function ticketInventory(tx: Prisma.TransactionClient, ticketTypeId: string) {
  const now = new Date();
  const held = await tx.eventTicketReservation.aggregate({
    where: { eventTicketTypeId: ticketTypeId, status: "ACTIVE", expiresAt: { gt: now } },
    _sum: { quantity: true },
  });
  const paid = await tx.eventTicketReservation.aggregate({
    where: { eventTicketTypeId: ticketTypeId, order: { is: { status: "PAID" } } },
    _sum: { quantity: true },
  });
  const refundedSingly = await countRefundedSingly(tx, ticketTypeId);
  return { reserved: held._sum.quantity ?? 0, sold: (paid._sum.quantity ?? 0) - refundedSingly };
}

function validateQuantityLimits(capacity: number, maxPerOrder: number, maxPerAttendee: number | null | undefined) {
  if (maxPerOrder > capacity) return "Maximum per order cannot be more than the capacity";
  if (maxPerAttendee !== null && maxPerAttendee !== undefined && maxPerAttendee > capacity) return "Maximum per attendee cannot be more than the capacity";
  return null;
}

function validateSaleWindow(saleStartsAt?: string | null, saleEndsAt?: string | null) {
  if (saleStartsAt && saleEndsAt && new Date(saleStartsAt).getTime() >= new Date(saleEndsAt).getTime()) {
    return "Sale end must be after sale start";
  }
  return null;
}

/** How many people asked to be told when this event's tickets go on sale and have not been told yet. */
router.get("/sale-alerts", async (req, res) => {
  const parsedQuery = z.object({ eventId: z.string().uuid() }).safeParse(req.query);
  if (!parsedQuery.success) return res.status(400).json({ error: "eventId is required" });
  // Any event the person may manage tickets for, exhibitions included (their tickets are managed on the exhibition screens).
  const access = await withLockedEventAccess(parsedQuery.data.eventId, req.user!, "ticketType:manage", async (_tx, scope) => ({ waiting: await countSaleAlertsWaiting(scope.id) }));
  if (!access) return res.status(404).json({ error: "Event not found" });
  return res.json(access);
});

/** The whole hall for the organizer: every seat of the event with its state, who sits where, the ticket types and the stage. */
router.get("/seat-map", async (req, res) => {
  const parsedQuery = z.object({ eventId: z.string().uuid() }).safeParse(req.query);
  if (!parsedQuery.success) return res.status(400).json({ error: "eventId is required" });
  const access = await withTicketEventAccess(parsedQuery.data.eventId, req.user!, async (tx) => {
    const eventId = parsedQuery.data.eventId;
    return {
      seats: await seatMapForEvent(tx, eventId, new Date()),
      holders: await seatHoldersOfEvent(tx, eventId),
      layout: await organizerSeatLayout(tx, eventId),
      ticketTypes: await tx.eventTicketType.findMany({ where: { eventId, status: { not: "ARCHIVED" } }, orderBy: [{ sortOrder: "asc" }, { price: "asc" }], select: { id: true, name: true, price: true, currency: true } }),
    };
  }, false);
  if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });
  return res.json(access.value);
});

const metres = (min: number, max: number) => z.number().finite().min(min).max(max);

/** Every part can be saved on its own, so two people working on one hall do not undo each other. */
const seatLayoutSchema = z.object({
  eventId: z.string().uuid(),
  stageLabel: z.string().trim().min(1).max(40).optional(),
  stageX: z.number().finite().min(-2000).max(6000).optional(),
  stageY: z.number().finite().min(-2000).max(6000).optional(),
  stageWidth: z.number().finite().min(40).max(3000).optional(),
  stageHeight: z.number().finite().min(20).max(1000).optional(),
  seatViewEnabled: z.boolean().optional(),
  stageElevation: metres(0, 5).optional(),
  stageWidthMetres: metres(2, 100).nullable().optional(),
  /** Only the sections named here change. */
  sectionHeights: z.record(z.string().trim().min(1).max(40), z.object({ floor: metres(0, 40), step: metres(0, 1) }))
    .refine((sections) => Object.keys(sections).length <= 100, "At most 100 sections").optional(),
  /** Always the whole list. */
  obstacles: z.array(z.object({
    id: z.string().uuid(),
    kind: z.enum(["pillar", "rail", "wall"]),
    x: z.number().finite().min(-10000).max(10000),
    y: z.number().finite().min(-10000).max(10000),
    width: z.number().finite().min(4).max(3000),
    depth: z.number().finite().min(4).max(3000),
    turn: z.number().finite().min(-360).max(360),
    bottom: metres(0, 40),
    height: metres(0.1, 30),
  })).max(60, "A hall can have at most 60 pillars, rails and walls").optional(),
  plan: z.object({
    x: z.number().finite().min(-10000).max(10000),
    y: z.number().finite().min(-10000).max(10000),
    width: z.number().finite().min(100).max(10000),
    opacity: z.number().int().min(5).max(100),
  }).partial().optional(),
});

router.put("/seat-layout", seatMapMutationRateLimit, async (req, res) => {
  const parsed = seatLayoutSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, plan, sectionHeights, ...stage } = parsed.data;
  const access = await withTicketEventAccess(eventId, req.user!, async (tx, event) => {
    if (CLOSED_EVENT_STATUSES.includes(event.status)) return { kind: "closed" } as const;
    if (stage.seatViewEnabled) {
      // Seats from before the hall map have no place of their own, so a view from them would be made up.
      const [seats, unplaced] = await Promise.all([
        tx.eventSeat.count({ where: { eventId } }),
        tx.eventSeat.count({ where: { eventId, OR: [{ x: null }, { y: null }] } }),
      ]);
      if (seats === 0) return { kind: "no_seats" } as const;
      if (unplaced > 0) return { kind: "unplaced" } as const;
    }
    // The Event row is locked, so the heights read here cannot change before they are written back.
    const current = sectionHeights ? await tx.eventSeatLayout.findUnique({ where: { eventId }, select: { sectionHeights: true } }) : null;
    const data = {
      ...stage,
      ...(sectionHeights ? { sectionHeights: { ...(current?.sectionHeights as Prisma.JsonObject | undefined), ...sectionHeights } } : {}),
      ...(plan?.x !== undefined ? { planX: plan.x } : {}),
      ...(plan?.y !== undefined ? { planY: plan.y } : {}),
      ...(plan?.width !== undefined ? { planWidth: plan.width } : {}),
      ...(plan?.opacity !== undefined ? { planOpacity: plan.opacity } : {}),
    };
    await tx.eventSeatLayout.upsert({ where: { eventId }, create: { eventId, ...data }, update: data });
    return { kind: "saved", layout: await organizerSeatLayout(tx, eventId) } as const;
  });
  if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });
  if (access.value.kind === "closed") return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
  if (access.value.kind === "no_seats") return res.status(409).json({ error: "Add seats before showing the view from them" });
  if (access.value.kind === "unplaced") return res.status(409).json({ error: "Some seats were made before the hall map and have no place on it, so the view from them is not known" });
  await logAudit({ actorUserId: req.user!.id, action: "event.seat_layout_updated", entityType: "Event", entityId: eventId, metadata: { changed: Object.keys(parsed.data).filter((key) => key !== "eventId"), ...(stage.seatViewEnabled !== undefined ? { seatViewEnabled: stage.seatViewEnabled } : {}) } });
  return res.json({ layout: access.value.layout });
});

const seatPlanQuery = z.object({ eventId: z.string().uuid() });
const SEATING_PLANS = "seating-plans";

/** Removes a plan's file unless a copy of the event still shows the same picture. */
async function deleteUnusedSeatingPlan(url: string) {
  if ((await prisma.eventSeatLayout.count({ where: { planUrl: url } })) > 0) return;
  // The database already says the plan is gone; a file left behind must not turn that into an error.
  await deleteStoredFile(privateStoredFileReference(SEATING_PLANS, path.posix.basename(url)))
    .catch((error) => console.error("Seating plan file could not be deleted:", error));
}

/** Answers the request itself when this person may not change this event's hall. Runs before any file is stored. */
async function requireSeatPlanAccess(req: Request, res: Response, next: NextFunction) {
  try {
    const query = seatPlanQuery.safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: "eventId is required" });
    const access = await withTicketEventAccess(query.data.eventId, req.user!, async (_tx, event) => event.status, false);
    if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Event not found" });
    if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });
    if (CLOSED_EVENT_STATUSES.includes(access.value)) return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
    return next();
  } catch (error) {
    return next(error);
  }
}

/** Sets (or with null removes) the plan under the seats. Null when the event can no longer be changed. */
async function saveSeatPlan(req: Request, eventId: string, plan: { planUrl: string; planAspect: number } | null) {
  const access = await withTicketEventAccess(eventId, req.user!, async (tx, event) => {
    if (CLOSED_EVENT_STATUSES.includes(event.status)) return null;
    const before = await tx.eventSeatLayout.findUnique({ where: { eventId }, select: { planUrl: true } });
    // A new picture starts at the usual place; a replaced one stays where the old one was fitted.
    const data = plan ?? { planUrl: null };
    await tx.eventSeatLayout.upsert({ where: { eventId }, create: { eventId, ...data }, update: data });
    return { previous: before?.planUrl ?? null, layout: await organizerSeatLayout(tx, eventId) };
  });
  return access?.kind === "ok" ? access.value : null;
}

/** The hall's own seating plan, to place the seats on. The browser turns a PDF into a picture first. */
router.post("/seat-plan", requireSeatPlanAccess, uploadRateLimit, handleUpload(uploadSeatingPlan, "plan"), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const eventId = seatPlanQuery.parse(req.query).eventId;
  const stored = privateStoredFileReference(SEATING_PLANS, req.file.filename);
  const aspect = z.coerce.number().finite().min(0.1).max(10).safeParse(req.body?.aspect);
  let saved: Awaited<ReturnType<typeof saveSeatPlan>> = null;
  try {
    if (!aspect.success) {
      await deleteStoredFile(stored);
      return res.status(400).json({ error: "This picture is too long and narrow to be a seating plan" });
    }
    saved = await saveSeatPlan(req, eventId, { planUrl: fileUrl(req, SEATING_PLANS, req.file.filename), planAspect: aspect.data });
    if (!saved) {
      await deleteStoredFile(stored);
      return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
    }
  } catch (error) {
    await deleteStoredFile(stored);
    return next(error);
  }
  if (saved.previous) await deleteUnusedSeatingPlan(saved.previous);
  await logAudit({ actorUserId: req.user!.id, action: "event.seating_plan_uploaded", entityType: "Event", entityId: eventId, metadata: { replaced: saved.previous !== null } });
  return res.status(201).json({ layout: saved.layout });
});

router.delete("/seat-plan", seatMapMutationRateLimit, requireSeatPlanAccess, async (req, res) => {
  const eventId = seatPlanQuery.parse(req.query).eventId;
  const saved = await saveSeatPlan(req, eventId, null);
  if (!saved) return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
  if (saved.previous) {
    await deleteUnusedSeatingPlan(saved.previous);
    await logAudit({ actorUserId: req.user!.id, action: "event.seating_plan_removed", entityType: "Event", entityId: eventId });
  }
  return res.json({ layout: saved.layout });
});

const SEAT_PHOTOS = "seat-photos";
const MAX_SEAT_PHOTOS = 30;
const photoFields = z.object({
  section: z.string().trim().min(1, "Choose the section the photo was taken from").max(40),
  row: z.string().trim().max(8).transform((row) => row || null).nullable().default(null),
  aspect: z.coerce.number().finite().min(0.3, "This photo is too long and narrow").max(4, "This photo is too long and narrow"),
});

/** Removes a photo's file unless a copy of the event still shows it. */
async function deleteUnusedSeatPhoto(url: string) {
  if ((await prisma.eventSeatLayout.count({ where: { photos: { array_contains: [{ url }] } } })) > 0) return;
  await deleteStoredFile(privateStoredFileReference(SEAT_PHOTOS, path.posix.basename(url)))
    .catch((error) => console.error("Seat photo file could not be deleted:", error));
}

/** Changes the list of photos while the Event row is locked. */
async function changeSeatPhotos(req: Request, eventId: string, change: (photos: SeatPhoto[], tx: Prisma.TransactionClient) => Promise<{ photos: SeatPhoto[] } | { kind: "full" | "no_such_seat" | "not_found" }>) {
  const access = await withTicketEventAccess(eventId, req.user!, async (tx, event) => {
    if (CLOSED_EVENT_STATUSES.includes(event.status)) return { kind: "closed" } as const;
    const result = await change((await organizerSeatLayout(tx, eventId)).photos, tx);
    if (!("photos" in result)) return result;
    const photos = result.photos as unknown as Prisma.InputJsonValue;
    await tx.eventSeatLayout.upsert({ where: { eventId }, create: { eventId, photos }, update: { photos } });
    return { kind: "saved", layout: await organizerSeatLayout(tx, eventId) } as const;
  });
  return access?.kind === "ok" ? access.value : ({ kind: "closed" } as const);
}

/** A photo of the stage, taken from a seat. Buyers see it when they look at the view from that part of the hall. */
router.post("/seat-photos", requireSeatPlanAccess, uploadRateLimit, handleUpload(uploadSeatPhoto, "photo"), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const eventId = seatPlanQuery.parse(req.query).eventId;
  const stored = privateStoredFileReference(SEAT_PHOTOS, req.file.filename);
  const discard = async (status: number, error: string) => {
    await deleteStoredFile(stored);
    return res.status(status).json({ error });
  };
  const fields = photoFields.safeParse(req.body);
  if (!fields.success) return discard(400, fields.error.issues[0].message);
  const { section, row, aspect } = fields.data;
  const photo: SeatPhoto = { id: randomUUID(), section, row, aspect, url: fileUrl(req, SEAT_PHOTOS, req.file.filename) };
  try {
    const result = await changeSeatPhotos(req, eventId, async (photos, tx) => {
      if (photos.length >= MAX_SEAT_PHOTOS) return { kind: "full" } as const;
      if ((await tx.eventSeat.count({ where: { eventId, section, ...(row ? { row } : {}) } })) === 0) return { kind: "no_such_seat" } as const;
      return { photos: [...photos, photo] };
    });
    if (result.kind === "full") return discard(409, `A hall can have at most ${MAX_SEAT_PHOTOS} photos. Remove one first.`);
    if (result.kind === "no_such_seat") return discard(400, row ? `There is no row ${row} in ${section}` : `There is no section ${section}`);
    if (result.kind !== "saved") return discard(409, CLOSED_EVENT_MESSAGE);
    await logAudit({ actorUserId: req.user!.id, action: "event.seat_photo_added", entityType: "Event", entityId: eventId, metadata: { section, row } });
    return res.status(201).json({ layout: result.layout });
  } catch (error) {
    await deleteStoredFile(stored);
    return next(error);
  }
});

router.delete("/seat-photos/:photoId", seatMapMutationRateLimit, requireSeatPlanAccess, async (req, res) => {
  const eventId = seatPlanQuery.parse(req.query).eventId;
  let gone: SeatPhoto | undefined;
  const result = await changeSeatPhotos(req, eventId, async (photos) => {
    gone = photos.find((photo) => photo.id === req.params.photoId);
    return gone ? { photos: photos.filter((photo) => photo !== gone) } : ({ kind: "not_found" } as const);
  });
  if (result.kind === "not_found") return res.status(404).json({ error: "Photo not found" });
  if (result.kind !== "saved") return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
  if (gone) await deleteUnusedSeatPhoto(gone.url);
  await logAudit({ actorUserId: req.user!.id, action: "event.seat_photo_removed", entityType: "Event", entityId: eventId, metadata: { section: gone?.section, row: gone?.row } });
  return res.json({ layout: result.layout });
});

const mapPlace = z.number().finite().min(-10000).max(10000);

const importSeatsSchema = z.object({
  eventId: z.string().uuid(),
  /** Where the plan shows the stage. Left out, the stage stays where it is. */
  stage: z.object({
    stageLabel: z.string().trim().min(1).max(40),
    stageX: z.number().finite().min(-2000).max(6000),
    stageY: z.number().finite().min(-2000).max(6000),
    stageWidth: z.number().finite().min(40).max(3000),
    stageHeight: z.number().finite().min(20).max(1000),
  }).optional(),
  groups: z.array(z.object({
    ticketTypeId: z.string().uuid(),
    section: z.string().trim().min(1, "Give every part of the hall a name").max(40),
    rows: z.array(z.object({
      row: z.string().trim().min(1, "Give every row a name").max(8),
      /** Number, place in the row (an aisle skips one), and where it is on the map. */
      seats: z.array(z.tuple([z.string().trim().min(1).max(8), z.number().int().min(0).max(2000), mapPlace, mapPlace])).min(1).max(1000),
    })).min(1).max(300),
  })).min(1).max(100),
});

/**
 * Creates the seats that were read from a seating plan and checked by the organizer, each at its own place. All of them or
 * none. The rules are those of adding a section by hand: seats that exist are never changed.
 */
router.post("/seats/import", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = importSeatsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, stage, groups } = parsed.data;
  const typeIds = [...new Set(groups.map((group) => group.ticketTypeId))].sort();
  const seats = groups.flatMap((group) => group.rows.flatMap(({ row, seats: inRow }) => inRow.map(([number, position, x, y]) => ({ eventId, eventTicketTypeId: group.ticketTypeId, section: group.section, row, number, position, x, y }))));
  const seen = new Set<string>();
  for (const seat of seats) {
    const key = JSON.stringify([seat.section, seat.row, seat.number]);
    if (seen.has(key)) return res.status(400).json({ error: `${seat.section}, row ${seat.row} has seat ${seat.number} twice. Rename the row or the part of the hall.` });
    seen.add(key);
  }
  const access = await withTicketEventAccess(eventId, req.user!, async (tx, event) => {
    if (CLOSED_EVENT_STATUSES.includes(event.status)) return { kind: "closed" } as const;
    await tx.$queryRaw`SELECT "id" FROM "event_ticket_types" WHERE "eventId" = ${eventId} AND "id" = ANY(${typeIds}) ORDER BY "id" FOR UPDATE`;
    const types = await tx.eventTicketType.findMany({ where: { eventId, id: { in: typeIds }, status: { not: "ARCHIVED" } }, select: { id: true, name: true, maxPerOrder: true } });
    if (types.length !== typeIds.length) return { kind: "type_not_found" } as const;
    for (const type of types) {
      const everUsed = await tx.eventTicketReservation.count({ where: { eventTicketTypeId: type.id } });
      if (everUsed > 0 && (await countSeatsOfType(tx, type.id)) === 0) return { kind: "sales_started", name: type.name } as const;
    }
    const existing = await tx.eventSeat.findMany({ where: { eventId }, select: { section: true, row: true, number: true } });
    if (existing.length + seats.length > MAX_SEATS_PER_EVENT) return { kind: "too_many" } as const;
    const clash = existing.find((seat) => seen.has(JSON.stringify([seat.section, seat.row, seat.number])));
    if (clash) return { kind: "exists", seat: clash } as const;
    await tx.eventSeat.createMany({ data: seats });
    for (const type of types) await syncSeatCapacity(tx, type.id, type.maxPerOrder);
    if (stage) await tx.eventSeatLayout.upsert({ where: { eventId }, create: { eventId, ...stage }, update: stage });
    return { kind: "created" } as const;
  });
  if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });
  const result = access.value;
  if (result.kind === "closed") return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
  if (result.kind === "type_not_found") return res.status(404).json({ error: "Ticket not found" });
  if (result.kind === "sales_started") return res.status(409).json({ error: `${result.name} already sold without seats, so it cannot become a seated one. Create a new seated ticket type instead.` });
  if (result.kind === "too_many") return res.status(400).json({ error: `An event can have at most ${MAX_SEATS_PER_EVENT} seats` });
  if (result.kind === "exists") return res.status(409).json({ error: `${result.seat.section}, row ${result.seat.row}, seat ${result.seat.number} already exists. Give this part of the hall another name, or remove the seats that are there first.` });
  await logAudit({ actorUserId: req.user!.id, action: "event.seats_imported", entityType: "Event", entityId: eventId, metadata: { seats: seats.length, sections: [...new Set(groups.map((group) => group.section))], ticketTypeIds: typeIds } });
  return res.status(201).json({ created: seats.length });
});

router.get("/", async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const access = await withTicketEventAccess(parsed.data.eventId, req.user!, async (tx, event) => {
    const tickets = await tx.eventTicketType.findMany({
      where: {
        eventId: event.id,
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });

    const withInventory = await Promise.all(
      tickets.map(async (ticket) => {
        const { sold, reserved } = await ticketInventory(tx, ticket.id);
        return { ...ticket, sold, reserved, remaining: Math.max(0, ticket.capacity - sold - reserved) };
      }),
    );
    return { tickets: withInventory };
  }, false);

  if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });
  return res.json(access.value);
});

router.post("/", eventTicketMutationRateLimit, async (req, res) => {
  const eventId = typeof req.body?.eventId === "string" ? req.body.eventId : "";
  if (!eventId) return res.status(400).json({ error: "eventId is required" });

  const access = await withTicketEventAccess(eventId, req.user!, async (tx, event) => {
    const parsed = ticketSchema.safeParse(req.body);
    if (!parsed.success) return { kind: "invalid", message: parsed.error.issues[0].message } as const;

    const saleWindowError = validateSaleWindow(parsed.data.saleStartsAt, parsed.data.saleEndsAt);
    if (saleWindowError) return { kind: "sale_window_error", message: saleWindowError } as const;
    if (CLOSED_EVENT_STATUSES.includes(event.status)) return { kind: "closed" } as const;

    const limitsError = validateQuantityLimits(parsed.data.capacity, parsed.data.maxPerOrder, parsed.data.maxPerAttendee);
    if (limitsError) return { kind: "limits_error", message: limitsError } as const;

    const clash = await tx.eventTicketType.findFirst({
      where: {
        eventId: event.id,
        status: { not: "ARCHIVED" },
        name: { equals: parsed.data.name, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (clash) return { kind: "name_conflict" } as const;

    const ticket = await tx.eventTicketType.create({
      data: {
        eventId: event.id,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        price: parsed.data.price,
        currency: parsed.data.currency,
        capacity: parsed.data.capacity,
        maxPerOrder: parsed.data.maxPerOrder,
        maxPerAttendee: parsed.data.maxPerAttendee ?? null,
        lowStockPercent: parsed.data.lowStockPercent,
        saleStartsAt: parsed.data.saleStartsAt ? new Date(parsed.data.saleStartsAt) : null,
        saleEndsAt: parsed.data.saleEndsAt ? new Date(parsed.data.saleEndsAt) : null,
        status: parsed.data.status,
        sortOrder: parsed.data.sortOrder,
        accessZones: parsed.data.accessZones,
      },
    });
    return { kind: "created", ticket } as const;
  });

  if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });
  if (access.value.kind === "invalid" || access.value.kind === "sale_window_error" || access.value.kind === "limits_error") {
    return res.status(400).json({ error: access.value.message });
  }
  if (access.value.kind === "closed") return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
  if (access.value.kind === "name_conflict") return res.status(409).json({ error: "A ticket type with this name already exists for this event" });

  const ticket = access.value.ticket;
  await logAudit({
    actorUserId: req.user!.id,
    action: "eventTicketType.created",
    entityType: "EventTicketType",
    entityId: ticket.id,
    metadata: { eventId, name: ticket.name, capacity: ticket.capacity, price: Number(ticket.price) },
  });
  return res.status(201).json({ ticket });
});
router.patch("/:id", eventTicketMutationRateLimit, async (req, res) => {
  const ticketScope = await prisma.eventTicketType.findUnique({
    where: { id: req.params.id },
    select: { eventId: true },
  });
  if (!ticketScope) return res.status(404).json({ error: "Ticket not found" });

  const access = await withTicketEventAccess(ticketScope.eventId, req.user!, async (tx, event) => {
    const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
      'SELECT "id" FROM "event_ticket_types" WHERE "id" = $1 AND "eventId" = $2 FOR UPDATE',
      req.params.id,
      event.id,
    );
    if (locked.length === 0) return { kind: "ticket_not_found" } as const;

    const existing = await tx.eventTicketType.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.eventId !== event.id) return { kind: "ticket_not_found" } as const;
    if (existing.status === "ARCHIVED") return { kind: "archived" } as const;
    if (CLOSED_EVENT_STATUSES.includes(event.status)) return { kind: "closed" } as const;

    const parsed = ticketSchema.partial().safeParse(req.body);
    if (!parsed.success) return { kind: "invalid", message: parsed.error.issues[0].message } as const;

    if (parsed.data.saleStartsAt !== undefined || parsed.data.saleEndsAt !== undefined) {
      const nextStart = parsed.data.saleStartsAt !== undefined ? parsed.data.saleStartsAt : existing.saleStartsAt?.toISOString() ?? null;
      const nextEnd = parsed.data.saleEndsAt !== undefined ? parsed.data.saleEndsAt : existing.saleEndsAt?.toISOString() ?? null;
      const saleWindowError = validateSaleWindow(nextStart, nextEnd);
      if (saleWindowError) return { kind: "sale_window_error", message: saleWindowError } as const;
    }

    if (parsed.data.capacity !== undefined || parsed.data.maxPerOrder !== undefined || parsed.data.maxPerAttendee !== undefined) {
      const limitsError = validateQuantityLimits(
        parsed.data.capacity ?? existing.capacity,
        parsed.data.maxPerOrder ?? existing.maxPerOrder,
        parsed.data.maxPerAttendee !== undefined ? parsed.data.maxPerAttendee : existing.maxPerAttendee,
      );
      if (limitsError) return { kind: "limits_error", message: limitsError } as const;
    }

    if (parsed.data.currency !== undefined && parsed.data.currency !== existing.currency) {
      const everUsed = await tx.eventTicketReservation.count({ where: { eventTicketTypeId: existing.id } });
      if (everUsed > 0) return { kind: "currency_locked" } as const;
    }

    if (parsed.data.name !== undefined && parsed.data.name.toLowerCase() !== existing.name.toLowerCase()) {
      const clash = await tx.eventTicketType.findFirst({
        where: {
          eventId: existing.eventId,
          status: { not: "ARCHIVED" },
          name: { equals: parsed.data.name, mode: "insensitive" },
          id: { not: existing.id },
        },
        select: { id: true },
      });
      if (clash) return { kind: "name_conflict" } as const;
    }

    if (parsed.data.capacity !== undefined && parsed.data.capacity < existing.capacity) {
      const now = new Date();
      const held = await tx.eventTicketReservation.aggregate({
        where: { eventTicketTypeId: existing.id, status: "ACTIVE", expiresAt: { gt: now } },
        _sum: { quantity: true },
      });
      const paid = await tx.eventTicketReservation.aggregate({
        where: { eventTicketTypeId: existing.id, order: { is: { status: "PAID" } } },
        _sum: { quantity: true },
      });
      const reserved = held._sum.quantity ?? 0;
      const sold = (paid._sum.quantity ?? 0) - (await countRefundedSingly(tx, existing.id));
      if (parsed.data.capacity < sold + reserved) {
        return { kind: "capacity_conflict", total: sold + reserved, sold, reserved } as const;
      }
    }

    // The capacity of a seated ticket type is its number of seats; the seat map sets it.
    const seated = (await countSeatsOfType(tx, existing.id)) > 0;
    const updateData = {
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
      ...(parsed.data.price !== undefined ? { price: parsed.data.price } : {}),
      ...(parsed.data.currency !== undefined ? { currency: parsed.data.currency } : {}),
      ...(parsed.data.capacity !== undefined && !seated ? { capacity: parsed.data.capacity } : {}),
      ...(parsed.data.maxPerOrder !== undefined ? { maxPerOrder: parsed.data.maxPerOrder } : {}),
      ...(parsed.data.maxPerAttendee !== undefined ? { maxPerAttendee: parsed.data.maxPerAttendee } : {}),
      ...(parsed.data.lowStockPercent !== undefined ? { lowStockPercent: parsed.data.lowStockPercent } : {}),
      ...(parsed.data.saleStartsAt !== undefined ? { saleStartsAt: parsed.data.saleStartsAt ? new Date(parsed.data.saleStartsAt) : null } : {}),
      ...(parsed.data.saleEndsAt !== undefined ? { saleEndsAt: parsed.data.saleEndsAt ? new Date(parsed.data.saleEndsAt) : null } : {}),
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
      ...(req.body?.accessZones !== undefined ? { accessZones: parsed.data.accessZones } : {}),
    };

    const ticket = await tx.eventTicketType.update({ where: { id: existing.id }, data: updateData });
    return { kind: "updated", ticket, changedFields: Object.keys(parsed.data) } as const;
  });

  if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Ticket not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });

  switch (access.value.kind) {
    case "ticket_not_found":
      return res.status(404).json({ error: "Ticket not found" });
    case "archived":
      return res.status(409).json({ error: "Archived tickets cannot be edited" });
    case "closed":
      return res.status(409).json({ error: CLOSED_EVENT_MESSAGE });
    case "invalid":
    case "sale_window_error":
    case "limits_error":
      return res.status(400).json({ error: access.value.message });
    case "currency_locked":
      return res.status(409).json({ error: "The currency cannot be changed after tickets have been reserved or sold" });
    case "name_conflict":
      return res.status(409).json({ error: "A ticket type with this name already exists for this event" });
    case "capacity_conflict":
      return res.status(409).json({
        error: "Capacity cannot be reduced below the " + access.value.total + " tickets already sold or held (" + access.value.sold + " sold, " + access.value.reserved + " held)",
      });
    case "updated":
      await logAudit({
        actorUserId: req.user!.id,
        action: "eventTicketType.updated",
        entityType: "EventTicketType",
        entityId: access.value.ticket.id,
        metadata: { eventId: access.value.ticket.eventId, changedFields: access.value.changedFields },
      });
      return res.json({ ticket: access.value.ticket });
  }
});

const generateSeatsSchema = z.object({
  section: z.string().trim().min(1).max(40),
  rows: z.array(z.object({
    row: z.string().trim().min(1).max(8),
    count: z.number().int().min(1).max(200),
    startNumber: z.number().int().min(1).max(9999).optional(),
  })).min(1).max(100),
  /** How many seats at the start of each row are for wheelchair users and companions. */
  accessibleSeatsPerRow: z.number().int().min(0).max(10).optional(),
  /** Keep a companion seat beside each wheelchair seat; the first rows' seats then come in pairs. */
  companionSeats: z.boolean().optional(),
  /** Where and how the section is drawn on the hall map. Anything left out gets a sensible default. */
  layout: z.object({
    originX: z.number().finite().min(-2000).max(6000).optional(),
    originY: z.number().finite().min(-2000).max(6000).optional(),
    seatGap: z.number().finite().min(24).max(80).optional(),
    rowGap: z.number().finite().min(28).max(120).optional(),
    curve: z.number().finite().min(0).max(240).optional(),
    aisleAfter: z.array(z.number().int().min(1).max(200)).max(6).optional(),
    aisleWidth: z.number().finite().min(8).max(120).optional(),
  }).optional(),
});

/**
 * Runs a seat-map change on one ticket type of a standalone event, under the same locks as ticket edits.
 * Answers the request itself when the ticket or event cannot be changed, and then returns null.
 */
async function runSeatChange<T>(
  req: import("express").Request,
  res: import("express").Response,
  work: (tx: Prisma.TransactionClient, ticket: { id: string; eventId: string; maxPerOrder: number }) => Promise<T>,
  options: { readOnly?: boolean } = {},
): Promise<T | null> {
  // Reading the seat list takes no locks and still works after the event ends or the ticket is archived,
  // so the organizer can see who sat where.
  const readOnly = options.readOnly === true;
  const id = String(req.params.id);
  const scope = await prisma.eventTicketType.findUnique({ where: { id }, select: { eventId: true } });
  if (!scope) { res.status(404).json({ error: "Ticket not found" }); return null; }
  const access = await withTicketEventAccess(scope.eventId, req.user!, async (tx, event) => {
    if (!readOnly) {
      const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>('SELECT "id" FROM "event_ticket_types" WHERE "id" = $1 AND "eventId" = $2 FOR UPDATE', id, event.id);
      if (locked.length === 0) return { kind: "ticket_not_found" } as const;
    }
    const ticket = await tx.eventTicketType.findUnique({ where: { id }, select: { id: true, eventId: true, maxPerOrder: true, status: true } });
    if (!ticket || ticket.eventId !== event.id) return { kind: "ticket_not_found" } as const;
    if (!readOnly && ticket.status === "ARCHIVED") return { kind: "archived" } as const;
    if (!readOnly && CLOSED_EVENT_STATUSES.includes(event.status)) return { kind: "closed" } as const;
    return { kind: "ok", value: await work(tx, ticket) } as const;
  }, !readOnly);
  if (!access || access.kind === "event_not_found") { res.status(404).json({ error: "Ticket not found" }); return null; }
  if (access.kind === "module_disabled") { res.status(409).json({ error: "Ticketing module is not enabled for this event" }); return null; }
  const inner = access.value;
  if (inner.kind === "ticket_not_found") { res.status(404).json({ error: "Ticket not found" }); return null; }
  if (inner.kind === "archived") { res.status(409).json({ error: "Archived tickets cannot be edited" }); return null; }
  if (inner.kind === "closed") { res.status(409).json({ error: CLOSED_EVENT_MESSAGE }); return null; }
  return inner.value;
}

/** Capacity of a seated ticket type is its seats that are not blocked. */
async function syncSeatCapacity(tx: Prisma.TransactionClient, ticketTypeId: string, maxPerOrder: number) {
  const open = await tx.eventSeat.count({ where: { eventTicketTypeId: ticketTypeId, blocked: false } });
  if (open > 0) await tx.eventTicketType.update({ where: { id: ticketTypeId }, data: { capacity: open, maxPerOrder: Math.min(maxPerOrder, open) } });
  return open;
}

router.get("/:id/seats", async (req, res) => {
  const seats = await runSeatChange(req, res, async (tx, ticket) => {
    const all = await seatMapForEvent(tx, ticket.eventId, new Date());
    return { seats: all.filter((seat) => seat.ticketTypeId === ticket.id), holders: await seatHoldersOfType(tx, ticket.id) };
  }, { readOnly: true });
  if (!seats) return;
  return res.json(seats);
});

router.post("/:id/seats/generate", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = generateSeatsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const result = await runSeatChange(req, res, async (tx, ticket) => {
    // A ticket type that already sold without seats cannot become seated. One that has seats can always get more
    // (an extra balcony); seats that exist are never changed.
    const everUsed = await tx.eventTicketReservation.count({ where: { eventTicketTypeId: ticket.id } });
    if (everUsed > 0 && (await countSeatsOfType(tx, ticket.id)) === 0) return { kind: "sales_started" } as const;
    const specs = parsed.data.rows;
    const labels = specs.map((spec) => spec.row.toLowerCase());
    if (new Set(labels).size !== labels.length) return { kind: "invalid", message: "Each row name can appear only once" } as const;
    const stage = await seatLayoutForEvent(tx, ticket.eventId);
    const place = await nextSectionOrigin(tx, ticket.eventId, stage);
    const given = parsed.data.layout ?? {};
    const seats = expandSeatRows(parsed.data.section, specs, {
      originX: given.originX ?? place.originX,
      originY: given.originY ?? place.originY,
      seatGap: given.seatGap ?? DEFAULT_GEOMETRY.seatGap,
      rowGap: given.rowGap ?? DEFAULT_GEOMETRY.rowGap,
      curve: given.curve ?? DEFAULT_GEOMETRY.curve,
      aisleAfter: given.aisleAfter ?? DEFAULT_GEOMETRY.aisleAfter,
      aisleWidth: given.aisleWidth ?? DEFAULT_GEOMETRY.aisleWidth,
    });
    const existingCount = await tx.eventSeat.count({ where: { eventId: ticket.eventId } });
    if (existingCount + seats.length > MAX_SEATS_PER_EVENT) return { kind: "invalid", message: `An event can have at most ${MAX_SEATS_PER_EVENT} seats` } as const;
    const accessible = parsed.data.accessibleSeatsPerRow ?? 0;
    try {
      if (parsed.data.companionSeats && accessible === 0) return { kind: "invalid", message: "Companion seats need at least one wheelchair seat per row" } as const;
      const ids = seats.map(() => randomUUID());
      // With companions, the first 2 x N seats of each row are pairs: a wheelchair seat, then its companion beside it.
      const companionOf = new Map<number, number>();
      if (parsed.data.companionSeats) {
        const byRow = new Map<string, number[]>();
        seats.forEach((seat, index) => byRow.set(seat.row, [...(byRow.get(seat.row) ?? []), index]));
        for (const [rowName, indexes] of byRow) {
          indexes.sort((a, b) => seats[a].position - seats[b].position);
          if (indexes.length < accessible * 2) return { kind: "invalid", message: `Row ${rowName} needs at least ${accessible * 2} seats for ${accessible} wheelchair seat${accessible === 1 ? "" : "s"} with companions` } as const;
          for (let pair = 0; pair < accessible; pair += 1) {
            const chair = indexes[pair * 2];
            const buddy = indexes[pair * 2 + 1];
            if (seats[buddy].position - seats[chair].position !== 1) return { kind: "invalid", message: `Row ${rowName}: an aisle falls between a wheelchair seat and its companion. Move the aisle or use fewer pairs.` } as const;
            companionOf.set(buddy, chair);
          }
        }
      }
      const chairs = new Set(companionOf.values());
      const isChair = (index: number) => (parsed.data.companionSeats ? chairs.has(index) : seats[index].position < accessible);
      await tx.eventSeat.createMany({
        data: seats.map((seat, index) => ({
          ...seat, id: ids[index], eventId: ticket.eventId, eventTicketTypeId: ticket.id,
          accessible: isChair(index),
          companionOfSeatId: companionOf.has(index) ? ids[companionOf.get(index)!] : null,
        })),
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return { kind: "invalid", message: "Some of these seats already exist in this section. Use a different section or row name." } as const;
      throw error;
    }
    const open = await syncSeatCapacity(tx, ticket.id, ticket.maxPerOrder);
    return { kind: "created", created: seats.length, open } as const;
  });
  if (!result) return;
  if (result.kind === "sales_started") return res.status(409).json({ error: "This ticket type already sold without seats, so it cannot become a seated one. Create a new seated ticket type instead." });
  if (result.kind === "invalid") return res.status(400).json({ error: result.message });
  await logAudit({ actorUserId: req.user!.id, action: "eventTicketType.seats_generated", entityType: "EventTicketType", entityId: req.params.id, metadata: { section: parsed.data.section, created: result.created, openSeats: result.open } });
  return res.status(201).json({ created: result.created, capacity: result.open });
});

const blockSeatsSchema = z.object({ seatIds: z.array(z.string().uuid()).min(1).max(500), blocked: z.boolean() });

router.post("/:id/seats/block", seatMapMutationRateLimit, async (req, res) => {
  const parsed = blockSeatsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const result = await runSeatChange(req, res, async (tx, ticket) => {
    const now = new Date();
    const map = await seatMapForEvent(tx, ticket.eventId, now);
    const byId = new Map(map.filter((seat) => seat.ticketTypeId === ticket.id).map((seat) => [seat.id, seat]));
    if (parsed.data.seatIds.some((id) => !byId.has(id))) return { kind: "invalid", message: "Seat not found" } as const;
    // Only free seats can be taken off sale; a seat someone holds or owns stays theirs.
    if (parsed.data.blocked && parsed.data.seatIds.some((id) => byId.get(id)!.state === "taken")) return { kind: "invalid", message: "A seat that is sold or held cannot be blocked" } as const;
    await tx.eventSeat.updateMany({ where: { id: { in: parsed.data.seatIds }, eventTicketTypeId: ticket.id }, data: { blocked: parsed.data.blocked } });
    const open = await syncSeatCapacity(tx, ticket.id, ticket.maxPerOrder);
    return { kind: "updated", open } as const;
  });
  if (!result) return;
  if (result.kind === "invalid") return res.status(400).json({ error: result.message });
  await logAudit({ actorUserId: req.user!.id, action: parsed.data.blocked ? "eventTicketType.seats_blocked" : "eventTicketType.seats_unblocked", entityType: "EventTicketType", entityId: req.params.id, metadata: { count: parsed.data.seatIds.length, openSeats: result.open } });
  return res.json({ capacity: result.open });
});

const limitedViewSchema = z.object({ seatIds: z.array(z.string().uuid()).min(1).max(500), limitedView: z.boolean() });

/** Marks seats with something in the way of the stage. It is a note for buyers, so a sold seat can be marked too. */
router.post("/:id/seats/limited-view", seatMapMutationRateLimit, async (req, res) => {
  const parsed = limitedViewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { limitedView } = parsed.data;
  const seatIds = [...new Set(parsed.data.seatIds)];
  const result = await runSeatChange(req, res, async (tx, ticket) => {
    const where = { id: { in: seatIds }, eventTicketTypeId: ticket.id };
    if ((await tx.eventSeat.count({ where })) !== seatIds.length) return { kind: "not_found" } as const;
    await tx.eventSeat.updateMany({ where, data: { limitedView } });
    return { kind: "updated" } as const;
  });
  if (!result) return;
  if (result.kind === "not_found") return res.status(404).json({ error: "Seat not found" });
  await logAudit({ actorUserId: req.user!.id, action: limitedView ? "eventTicketType.seats_limited_view" : "eventTicketType.seats_clear_view", entityType: "EventTicketType", entityId: req.params.id, metadata: { count: seatIds.length } });
  return res.json({ updated: seatIds.length });
});

const moveSeatSchema = z.object({ ticketId: z.string().uuid(), seatId: z.string().uuid() });

router.post("/:id/seats/move", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = moveSeatSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const result = await runSeatChange(req, res, async (tx, ticket) => {
    try {
      const moved = await moveTicketSeat(tx, { eventId: ticket.eventId, ticketTypeId: ticket.id, ticketId: parsed.data.ticketId, seatId: parsed.data.seatId, now: new Date() });
      const event = await tx.event.findUniqueOrThrow({ where: { id: ticket.eventId }, select: { title: true } });
      await enqueueNotificationIntent({
        eventKey: `event-seat-changed:${moved.ticketId}:${Date.now()}`,
        idempotencyKey: `event-seat-changed:${moved.ticketId}:${moved.label}:${Date.now()}`,
        eventType: "EVENT_SEAT_CHANGED",
        entityType: "EventTicket",
        entityId: moved.ticketId,
        payload: { userId: moved.userId, eventId: ticket.eventId, eventTitle: event.title, seatLabel: moved.label, actionUrl: `/my-tickets/event/${moved.ticketId}` },
        actorUserId: req.user!.id,
      }, tx);
      return { kind: "moved", ...moved } as const;
    } catch (error) {
      if (error instanceof SeatMoveError) return { kind: "refused", code: error.code, message: error.message } as const;
      throw error;
    }
  });
  if (!result) return;
  if (result.kind === "refused") return res.status(result.code === "TICKET_NOT_FOUND" || result.code === "SEAT_NOT_FOUND" ? 404 : 409).json({ error: result.message, code: result.code });
  await logAudit({ actorUserId: req.user!.id, action: "eventTicket.seat_moved", entityType: "EventTicket", entityId: result.ticketId, metadata: { from: result.previous, to: result.label } });
  return res.json({ ticketId: result.ticketId, seatLabel: result.label });
});

const shiftSchema = z.object({
  section: z.string().trim().min(1).max(40),
  dx: z.number().finite().min(-6000).max(6000).default(0),
  dy: z.number().finite().min(-6000).max(6000).default(0),
  /** Degrees clockwise on the map, around the middle of the section. */
  rotate: z.number().finite().min(-360).max(360).default(0),
  /** 1.1 draws the section a tenth larger, around its middle. */
  scale: z.number().finite().min(0.5).max(2).default(1),
});

router.post("/:id/seats/shift", seatMapMutationRateLimit, async (req, res) => {
  const parsed = shiftSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { section, dx, dy, rotate, scale } = parsed.data;
  const cos = Math.cos((rotate * Math.PI) / 180) * scale;
  const sin = Math.sin((rotate * Math.PI) / 180) * scale;
  const result = await runSeatChange(req, res, async (tx, ticket) => {
    // Only the drawing moves. Seats keep their row, number, owner and price.
    const moved = await tx.$executeRaw`
      WITH middle AS (
        SELECT (MIN("x") + MAX("x")) / 2 AS "x", (MIN("y") + MAX("y")) / 2 AS "y" FROM "event_seats"
         WHERE "eventTicketTypeId" = ${ticket.id} AND "section" = ${section})
      UPDATE "event_seats" s
         SET "x" = m."x" + (s."x" - m."x") * ${cos}::float8 - (s."y" - m."y") * ${sin}::float8 + ${dx}::float8,
             "y" = m."y" + (s."x" - m."x") * ${sin}::float8 + (s."y" - m."y") * ${cos}::float8 + ${dy}::float8,
             "updatedAt" = NOW()
        FROM middle m
       WHERE s."eventTicketTypeId" = ${ticket.id} AND s."section" = ${section} AND s."x" IS NOT NULL AND s."y" IS NOT NULL`;
    return { moved };
  });
  if (!result) return;
  await logAudit({ actorUserId: req.user!.id, action: "eventTicketType.seats_moved_on_map", entityType: "EventTicketType", entityId: req.params.id, metadata: { section, seats: result.moved } });
  return res.json({ moved: result.moved });
});

router.delete("/:id/seats", eventTicketMutationRateLimit, async (req, res) => {
  const result = await runSeatChange(req, res, async (tx, ticket) => {
    const everUsed = await tx.eventTicketReservation.count({ where: { eventTicketTypeId: ticket.id } });
    if (everUsed > 0) return { kind: "sales_started" } as const;
    const removed = await tx.eventSeat.deleteMany({ where: { eventTicketTypeId: ticket.id } });
    return { kind: "removed", removed: removed.count } as const;
  });
  if (!result) return;
  if (result.kind === "sales_started") return res.status(409).json({ error: "Seats cannot be removed after tickets have been reserved or sold" });
  await logAudit({ actorUserId: req.user!.id, action: "eventTicketType.seats_removed", entityType: "EventTicketType", entityId: req.params.id, metadata: { removed: result.removed } });
  return res.json({ removed: result.removed });
});

router.delete("/:id", eventTicketMutationRateLimit, async (req, res) => {
  const ticketScope = await prisma.eventTicketType.findUnique({
    where: { id: req.params.id },
    select: { eventId: true },
  });
  if (!ticketScope) return res.status(404).json({ error: "Ticket not found" });

  const access = await withTicketEventAccess(ticketScope.eventId, req.user!, async (tx, event) => {
    const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
      'SELECT "id" FROM "event_ticket_types" WHERE "id" = $1 AND "eventId" = $2 FOR UPDATE',
      req.params.id,
      event.id,
    );
    if (locked.length === 0) return { kind: "ticket_not_found" } as const;

    const existing = await tx.eventTicketType.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.eventId !== event.id) return { kind: "ticket_not_found" } as const;
    if (existing.status === "ARCHIVED") return { kind: "already_archived" } as const;

    const ticket = await tx.eventTicketType.update({
      where: { id: existing.id },
      data: { status: "ARCHIVED" },
    });
    return { kind: "archived", ticket } as const;
  });

  if (!access || access.kind === "event_not_found") return res.status(404).json({ error: "Ticket not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: "Ticketing module is not enabled for this event" });
  if (access.value.kind === "ticket_not_found") return res.status(404).json({ error: "Ticket not found" });
  if (access.value.kind === "already_archived") return res.status(409).json({ error: "Ticket is already archived" });

  await logAudit({
    actorUserId: req.user!.id,
    action: "eventTicketType.archived",
    entityType: "EventTicketType",
    entityId: access.value.ticket.id,
    metadata: { eventId: access.value.ticket.eventId },
  });
  return res.json({ ticket: access.value.ticket });
});

export default router;
