import { Router, type Request, type Response } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { logAudit } from "../lib/audit";
import { countSeatsOfType } from "../lib/eventSeats";
import { deleteUnusedSeatingPlan, deleteUnusedSeatPhoto } from "../lib/hallFiles";
import { applyHall, HALL_LIST_FIELDS, hallFiles, hallPreview, MAX_SAVED_HALLS, readHall, type HallBand } from "../lib/savedHalls";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { eventTicketMutationRateLimit, seatMapMutationRateLimit } from "../middleware/rateLimit";
import { CLOSED_EVENT_MESSAGE, CLOSED_EVENT_STATUSES, syncSeatCapacity, withTicketEventAccess, type TicketEvent } from "./eventTickets";

/**
 * Halls an organizer keeps to use again. They are always reached from one of the organizer's events: the person needs the
 * right to manage that event's tickets, and sees only the halls of the organizer the event belongs to.
 */
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const eventQuery = z.object({ eventId: z.string().uuid() });
const hallName = z.string().trim().min(1, "Give the hall a name").max(80, "A hall's name can be at most 80 characters");
const NOT_FOUND = { kind: "refused", status: 404, error: "Saved hall not found" } as const;
const refused = (status: number, error: string, code?: string) => ({ kind: "refused", status, error, ...(code ? { code } : {}) }) as const;
const nameTaken = (name: string) => refused(409, `You already have a saved hall called ${name}`, "HALL_NAME_TAKEN");

type Outcome<T> = { kind: "refused"; status: number; error: string; code?: string } | { kind: "done"; value: T };

/** Does the work for an event the person may manage, or answers the request itself and returns null. The organizer is locked meanwhile. */
async function forEvent<T>(req: Request, res: Response, eventId: string, work: (tx: Prisma.TransactionClient, event: TicketEvent) => Promise<Outcome<T>>): Promise<T | null> {
  const access = await withTicketEventAccess(eventId, req.user!, work, req.method !== "GET");
  if (!access || access.kind === "event_not_found") { res.status(404).json({ error: "Event not found" }); return null; }
  if (access.kind === "module_disabled") { res.status(409).json({ error: "Ticketing module is not enabled for this event" }); return null; }
  if (access.value.kind === "refused") {
    const { status, error, code } = access.value;
    res.status(status).json({ error, ...(code ? { code } : {}) });
    return null;
  }
  return access.value.value;
}

async function cleanFiles(files: { planUrl: string | null; photos: string[] } | null) {
  if (files?.planUrl) await deleteUnusedSeatingPlan(files.planUrl);
  for (const url of files?.photos ?? []) await deleteUnusedSeatPhoto(url);
}

const sameName = (organizerId: string, name: string, besides?: string) =>
  ({ organizerId, name: { equals: name, mode: "insensitive" as const }, ...(besides ? { id: { not: besides } } : {}) });

router.get("/", async (req, res) => {
  const query = eventQuery.safeParse(req.query);
  if (!query.success) return res.status(400).json({ error: "eventId is required" });
  const halls = await forEvent(req, res, query.data.eventId, async (tx, event) => ({
    kind: "done", value: await tx.savedHall.findMany({ where: { organizerId: event.organizerId }, orderBy: { name: "asc" }, select: HALL_LIST_FIELDS }),
  }));
  if (halls) return res.json({ halls });
});

/** One hall with its seats, to look at before using it. */
router.get("/:id", async (req, res) => {
  const query = eventQuery.safeParse(req.query);
  if (!query.success) return res.status(400).json({ error: "eventId is required" });
  const hall = await forEvent(req, res, query.data.eventId, async (tx, event) => {
    const found = await tx.savedHall.findFirst({ where: { id: req.params.id, organizerId: event.organizerId } });
    return found ? { kind: "done", value: found } : NOT_FOUND;
  });
  if (hall) return res.json(hallPreview(hall));
});

/** Saves the hall of an event. With `replaceId` it takes the place of a hall saved before. */
router.post("/", seatMapMutationRateLimit, async (req, res) => {
  const parsed = z.object({ eventId: z.string().uuid(), name: hallName, replaceId: z.string().uuid().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, name, replaceId } = parsed.data;
  const saved = await forEvent(req, res, eventId, async (tx, { organizerId }) => {
    const before = replaceId ? await tx.savedHall.findFirst({ where: { id: replaceId, organizerId } }) : null;
    if (replaceId && !before) return NOT_FOUND;
    const clash = await tx.savedHall.findFirst({ where: sameName(organizerId, name, replaceId), select: { name: true } });
    if (clash) return nameTaken(clash.name);
    if (!before && (await tx.savedHall.count({ where: { organizerId } })) >= MAX_SAVED_HALLS) return refused(409, `You can keep at most ${MAX_SAVED_HALLS} halls. Delete one first.`);
    const hall = await readHall(tx, eventId);
    if (!hall) return refused(409, "Add seats before saving the hall");
    const row = before
      ? await tx.savedHall.update({ where: { id: before.id }, data: { ...hall, name }, select: HALL_LIST_FIELDS })
      : await tx.savedHall.create({ data: { ...hall, name, organizerId }, select: HALL_LIST_FIELDS });
    return { kind: "done", value: { hall: row, filesBefore: before ? hallFiles(before) : null } };
  });
  if (!saved) return;
  await cleanFiles(saved.filesBefore);
  await logAudit({ actorUserId: req.user!.id, action: replaceId ? "savedHall.replaced" : "savedHall.created", entityType: "SavedHall", entityId: saved.hall.id, metadata: { eventId, name, seats: saved.hall.seatCount } });
  return res.status(replaceId ? 200 : 201).json({ hall: saved.hall });
});

router.patch("/:id", seatMapMutationRateLimit, async (req, res) => {
  const parsed = z.object({ eventId: z.string().uuid(), name: hallName }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, name } = parsed.data;
  const hall = await forEvent(req, res, eventId, async (tx, { organizerId }) => {
    if (!(await tx.savedHall.findFirst({ where: { id: req.params.id, organizerId }, select: { id: true } }))) return NOT_FOUND;
    const clash = await tx.savedHall.findFirst({ where: sameName(organizerId, name, req.params.id), select: { name: true } });
    if (clash) return nameTaken(clash.name);
    return { kind: "done", value: await tx.savedHall.update({ where: { id: req.params.id }, data: { name }, select: HALL_LIST_FIELDS }) };
  });
  if (!hall) return;
  await logAudit({ actorUserId: req.user!.id, action: "savedHall.renamed", entityType: "SavedHall", entityId: hall.id, metadata: { name } });
  return res.json({ hall });
});

/** Events that used the hall keep their seats: they have their own copy. */
router.delete("/:id", seatMapMutationRateLimit, async (req, res) => {
  const query = eventQuery.safeParse(req.query);
  if (!query.success) return res.status(400).json({ error: "eventId is required" });
  const gone = await forEvent(req, res, query.data.eventId, async (tx, { organizerId }) => {
    const hall = await tx.savedHall.findFirst({ where: { id: req.params.id, organizerId }, select: { id: true, name: true, planUrl: true, photos: true } });
    if (!hall) return NOT_FOUND;
    await tx.savedHall.delete({ where: { id: hall.id } });
    return { kind: "done", value: hall };
  });
  if (!gone) return;
  await cleanFiles(hallFiles(gone));
  await logAudit({ actorUserId: req.user!.id, action: "savedHall.deleted", entityType: "SavedHall", entityId: gone.id, metadata: { name: gone.name } });
  return res.status(204).send();
});

const applySchema = z.object({
  eventId: z.string().uuid(),
  /** What each price band is sold as. A band that is not named here is left out of the event. */
  bands: z.array(z.union([
    z.object({ band: z.number().int().min(0), ticketTypeId: z.string().uuid() }).strict(),
    z.object({
      band: z.number().int().min(0),
      newTicket: z.object({
        name: z.string().trim().min(1, "Give every new ticket a name").max(160),
        price: z.number({ message: "Give every new ticket a price; 0 makes it free" }).finite().min(0).max(99999999.99)
          .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Price can have at most 2 decimal places"),
      }),
    }).strict(),
  ])).min(1, "Choose at least one part of the hall to sell").max(200),
});

/** Uses a saved hall for an event without seats: all of it or nothing. */
router.post("/:id/apply", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = applySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { eventId, bands } = parsed.data;
  const result = await forEvent(req, res, eventId, async (tx, event) => {
    if (CLOSED_EVENT_STATUSES.includes(event.status)) return refused(409, CLOSED_EVENT_MESSAGE);
    const hall = await tx.savedHall.findFirst({ where: { id: req.params.id, organizerId: event.organizerId } });
    if (!hall) return NOT_FOUND;
    const known = (hall.bands as unknown as HallBand[]).length;
    if (new Set(bands.map((one) => one.band)).size !== bands.length || bands.some((one) => one.band >= known)) return refused(400, "The parts of the hall do not match this saved hall. Reload the page and try again.");
    if ((await tx.eventSeat.count({ where: { eventId } })) > 0) return refused(409, "This event already has seats. Remove them before using a saved hall.");

    const wanted = [...new Set(bands.flatMap((one) => ("ticketTypeId" in one ? [one.ticketTypeId] : [])))].sort();
    if (wanted.length > 0) await tx.$queryRaw`SELECT "id" FROM "event_ticket_types" WHERE "eventId" = ${eventId} AND "id" = ANY(${wanted}) ORDER BY "id" FOR UPDATE`;
    const current = await tx.eventTicketType.findMany({ where: { eventId, status: { not: "ARCHIVED" } }, select: { id: true, name: true, sortOrder: true } });
    for (const id of wanted) {
      const type = current.find((one) => one.id === id);
      if (!type) return refused(404, "Ticket not found");
      if ((await tx.eventTicketReservation.count({ where: { eventTicketTypeId: id } })) > 0 && (await countSeatsOfType(tx, id)) === 0) return refused(409, `${type.name} already sold without seats, so it cannot become a seated one. Create a new ticket for these seats instead.`);
    }

    const names = new Set(current.map((type) => type.name.toLowerCase()));
    for (const one of bands) {
      if (!("newTicket" in one)) continue;
      const { name } = one.newTicket;
      if (names.has(name.toLowerCase())) return refused(409, `There is already a ticket called ${name}. Choose it for these seats, or give the new ticket another name.`);
      names.add(name.toLowerCase());
    }

    // Everything is checked: a refusal from here on would leave half of the work behind.
    const typeOf = new Map<number, string>();
    let sortOrder = current.reduce((most, type) => Math.max(most, type.sortOrder), -1);
    const made: Array<{ id: string; name: string; price: number }> = [];
    for (const one of [...bands].sort((a, b) => a.band - b.band)) {
      if ("ticketTypeId" in one) { typeOf.set(one.band, one.ticketTypeId); continue; }
      const { name, price } = one.newTicket;
      sortOrder = Math.min(sortOrder + 1, 100000);
      // The seats decide the capacity, a few lines below.
      const type = await tx.eventTicketType.create({ data: { eventId, name, price, currency: "INR", capacity: 10, maxPerOrder: 10, sortOrder }, select: { id: true } });
      made.push({ id: type.id, name, price });
      typeOf.set(one.band, type.id);
    }
    const applied = await applyHall(tx, hall, eventId, typeOf);
    const types = await tx.eventTicketType.findMany({ where: { id: { in: [...new Set(typeOf.values())] } }, select: { id: true, maxPerOrder: true } });
    for (const type of types) await syncSeatCapacity(tx, type.id, type.maxPerOrder);
    return { kind: "done", value: { hall, made, ...applied } };
  });
  if (!result) return;
  await cleanFiles(result.filesBefore);
  for (const { id, name, price } of result.made) await logAudit({ actorUserId: req.user!.id, action: "eventTicketType.created", entityType: "EventTicketType", entityId: id, metadata: { eventId, name, price, savedHallId: result.hall.id } });
  await logAudit({ actorUserId: req.user!.id, action: "savedHall.used", entityType: "Event", entityId: eventId, metadata: { savedHallId: result.hall.id, name: result.hall.name, seats: result.seats } });
  return res.status(201).json({ created: result.seats, newTickets: result.made.length });
});

export default router;
