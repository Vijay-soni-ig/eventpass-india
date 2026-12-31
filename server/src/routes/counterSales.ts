import { Prisma } from "@prisma/client";
import { Router, type Response } from "express";
import { z } from "zod";
import { isUndeliverableEmail } from "../lib/counterHolder";
import { counterAccess, counterBook, counterClosed, CounterSaleError, createCounterSale, loadCounterEvent, loadCounterSale, MAX_COUNTER_TICKETS, undoCounterSale } from "../lib/counterSales";
import { EntitlementError, logEntitlementBlocked, sendEntitlementError } from "../lib/entitlementService";
import { SEAT_ERRORS, seatLayoutForEvent, seatMapForEvent, type SeatState } from "../lib/eventSeats";
import { HoldStockError } from "../lib/eventTicketHolds";
import { prisma } from "../lib/prisma";
import { RefundError } from "../lib/refundService";
import { getTicketInventoryUsage } from "../lib/ticketInventory";
import { renderOrderTicketsPdf } from "../lib/ticketPdfData";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { badgePdfRateLimit, counterSaleRateLimit } from "../middleware/rateLimit";

/** Selling tickets at the counter, giving guest tickets, and the book of both. */
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const id = z.string().uuid();
const optionalText = (max: number, what: string) => z.string().trim().max(max, `${what} can be at most ${max} characters`).optional().transform((value) => value || null);
const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid day").refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Choose a valid day");

const saleSchema = z.object({
  eventId: id,
  kind: z.enum(["SALE", "GUEST"]),
  lines: z.array(z.object({
    eventTicketTypeId: id,
    quantity: z.number().int().positive().max(MAX_COUNTER_TICKETS),
    seatIds: z.array(id).max(MAX_COUNTER_TICKETS).default([]),
    /** What the buyer pays for one ticket. Left out for a guest ticket. */
    unitPrice: z.number().finite().min(0).max(9999999.99).refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "A price can have at most 2 decimal places").optional(),
  })).min(1, "Choose at least one ticket").max(20),
  attendeeName: optionalText(200, "The name"),
  attendeeEmail: z.string().trim().toLowerCase().max(254).email("Check the email address").refine((email) => !isUndeliverableEmail(email), "This email address can't receive mail. Leave it empty if there is none.").or(z.literal("")).optional().transform((value) => value || null),
  attendeePhone: optionalText(20, "The phone number"),
  visitDate: calendarDay.optional().transform((value) => value ?? null),
  method: z.enum(["CASH", "UPI", "CARD", "BANK", "OTHER"]).optional().transform((value) => value ?? null),
  reference: optionalText(80, "The reference"),
  guestReason: z.enum(["GUEST", "SPONSOR", "VIP", "PERFORMER", "PRESS", "STAFF", "FREE_ENTRY", "OTHER"]).optional().transform((value) => value ?? null),
  note: optionalText(300, "The note"),
})
  .refine((sale) => new Set(sale.lines.map((line) => line.eventTicketTypeId)).size === sale.lines.length, "Each ticket type can appear only once in a sale")
  .refine((sale) => sale.lines.every((line) => new Set(line.seatIds).size === line.seatIds.length), "The same seat was chosen twice")
  .refine((sale) => sale.lines.reduce((sum, line) => sum + line.quantity, 0) <= MAX_COUNTER_TICKETS, `One sale can hold at most ${MAX_COUNTER_TICKETS} tickets`)
  .refine((sale) => sale.kind !== "SALE" || sale.method !== null, "Choose how the buyer paid")
  .refine((sale) => sale.kind !== "SALE" || sale.lines.every((line) => line.unitPrice !== undefined), "Enter the price of each ticket")
  .refine((sale) => sale.kind !== "SALE" || sale.lines.every((line) => line.unitPrice === undefined || line.unitPrice > 0), "A ticket that costs nothing is given as a guest ticket")
  .refine((sale) => sale.kind !== "GUEST" || sale.lines.every((line) => !line.unitPrice), "A guest ticket has no price")
  .refine((sale) => sale.kind !== "GUEST" || sale.guestReason !== null, "Choose why the ticket is free")
  .refine((sale) => sale.lines.reduce((sum, line) => sum + (line.unitPrice ?? 0) * line.quantity, 0) <= 99999999.99, "This total is too high for one sale");

const notFound = (res: Response) => res.status(404).json({ error: "Event not found" });

/** Everything the counter page needs once: the event, its ticket types and the hall. */
router.get("/setup", async (req, res) => {
  const eventId = id.safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const access = await counterAccess(prisma, eventId.data, req.user!);
  if (!access) return notFound(res);
  const now = new Date();
  const [event, types, seats, layout] = await Promise.all([
    loadCounterEvent(prisma, eventId.data),
    prisma.eventTicketType.findMany({
      where: { eventId: eventId.data, status: { not: "ARCHIVED" } },
      orderBy: [{ sortOrder: "asc" }, { price: "asc" }, { id: "asc" }],
      select: { id: true, name: true, price: true, currency: true, capacity: true, legacyTicketTypeId: true, allDays: true },
    }),
    seatMapForEvent(prisma, eventId.data, now),
    seatLayoutForEvent(prisma, eventId.data),
  ]);
  if (!event) return notFound(res);
  const seated = new Set(seats.map((seat) => seat.ticketTypeId));
  const shown = new Set(types.map((type) => type.id));
  const ticketTypes = await Promise.all(types.map(async ({ legacyTicketTypeId, capacity, ...type }) => ({
    ...type,
    price: Number(type.price),
    seated: seated.has(type.id),
    remaining: Math.max(0, capacity - (await getTicketInventoryUsage(prisma, { legacyTicketTypeId, eventTicketTypeId: type.id }, now)).totalConsumedQuantity),
  })));
  return res.json({
    event: {
      id: event.id, title: event.title,
      startDate: event.startDate?.toISOString().slice(0, 10) ?? null, endDate: event.endDate?.toISOString().slice(0, 10) ?? null,
      timezone: event.timezone, asksVisitDate: Boolean(event.exhibition),
    },
    closed: counterClosed(event, now),
    access: { sell: access.sell, seeAll: access.seeAll },
    ticketTypes,
    seats: seats.filter((seat) => shown.has(seat.ticketTypeId)),
    layout,
  });
});

const LETTERS: Record<SeatState, string> = { available: "a", taken: "t", blocked: "b" };

/** What changes while the page is open: the state of each seat (one letter each, by id order of the setup) and what is left. */
router.get("/state", async (req, res) => {
  const eventId = id.safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const access = await counterAccess(prisma, eventId.data, req.user!);
  if (!access) return notFound(res);
  const now = new Date();
  const types = await prisma.eventTicketType.findMany({ where: { eventId: eventId.data, status: { not: "ARCHIVED" } }, select: { id: true, capacity: true, legacyTicketTypeId: true } });
  const shown = new Set(types.map((type) => type.id));
  const [seats, remaining] = await Promise.all([
    seatMapForEvent(prisma, eventId.data, now),
    Promise.all(types.map(async (type) => [type.id, Math.max(0, type.capacity - (await getTicketInventoryUsage(prisma, { legacyTicketTypeId: type.legacyTicketTypeId, eventTicketTypeId: type.id }, now)).totalConsumedQuantity)] as const)),
  ]);
  return res.json({ states: seats.filter((seat) => shown.has(seat.ticketTypeId)).map((seat) => LETTERS[seat.state]).join(""), remaining: Object.fromEntries(remaining) });
});

function sendCounterError(res: Response, error: unknown): Response {
  if (error instanceof CounterSaleError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error instanceof RefundError) return res.status(409).json({ error: error.message, code: error.code });
  if (error instanceof HoldStockError) {
    return res.status(409).json({ error: error.remaining > 0 ? `Only ${error.remaining} ${error.ticketTypeName} ticket${error.remaining === 1 ? "" : "s"} left.` : `${error.ticketTypeName} tickets are sold out.`, code: "SOLD_OUT" });
  }
  const code = error instanceof Error ? error.message : "";
  if (SEAT_ERRORS[code]) return res.status(409).json({ error: SEAT_ERRORS[code], code });
  throw error;
}

router.post("/", counterSaleRateLimit, async (req, res) => {
  const parsed = saleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const key = req.header("Idempotency-Key")?.trim();
  if (!key || key.length > 100) return res.status(400).json({ error: "An Idempotency-Key header is required" });
  const { lines, attendeeName, ...sale } = parsed.data;
  const input = {
    ...sale,
    attendeeName: attendeeName ?? "Guest",
    // A free ticket has no way of paying, and a paid one no reason to be free.
    method: sale.kind === "SALE" ? sale.method : null,
    reference: sale.kind === "SALE" ? sale.reference : null,
    guestReason: sale.kind === "GUEST" ? sale.guestReason : null,
    lines: lines.map((line) => ({ ...line, unitPrice: line.unitPrice ?? 0 })),
  };
  try {
    let result: Awaited<ReturnType<typeof createCounterSale>>;
    try {
      result = await createCounterSale(req.user!, input, key);
    } catch (error) {
      // The same press arrived twice, for two of this organizer's events: the first one made the sale.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
      result = await createCounterSale(req.user!, input, key);
    }
    const made = await loadCounterSale(req.user!, result.saleId);
    return res.status(result.replayed ? 200 : 201).json({ sale: made });
  } catch (error) {
    if (error instanceof EntitlementError) {
      const event = await prisma.event.findUnique({ where: { id: input.eventId }, select: { organizerId: true } });
      if (event) await logEntitlementBlocked(event.organizerId, req.user!.id, error);
      return sendEntitlementError(res, error, event ? { organizerId: event.organizerId, eventId: input.eventId } : {});
    }
    return sendCounterError(res, error);
  }
});

const bookSchema = z.object({
  eventId: id,
  page: z.coerce.number().int().min(1).max(10000).default(1),
  q: z.string().trim().max(120).default(""),
  day: calendarDay.optional(),
});

router.get("/", async (req, res) => {
  const parsed = bookSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const book = await counterBook(req.user!, { ...parsed.data, day: parsed.data.day ?? null });
  if (!book) return notFound(res);
  return res.json(book);
});

router.get("/:id", async (req, res) => {
  const sale = id.safeParse(req.params.id).success ? await loadCounterSale(req.user!, req.params.id) : null;
  if (!sale) return res.status(404).json({ error: "Sale not found" });
  return res.json({ sale });
});

router.get("/:id/tickets.pdf", badgePdfRateLimit, async (req, res) => {
  const sale = id.safeParse(req.params.id).success ? await loadCounterSale(req.user!, req.params.id) : null;
  if (!sale) return res.status(404).json({ error: "Sale not found" });
  const { orderId } = await prisma.eventCounterSale.findUniqueOrThrow({ where: { id: sale.id }, select: { orderId: true } });
  const rendered = await renderOrderTicketsPdf(orderId);
  if (!rendered) return res.status(409).json({ error: "This sale has no tickets left to print." });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${rendered.fileName}"`);
  res.setHeader("Cache-Control", "no-store");
  return res.send(rendered.pdf);
});

router.post("/:id/undo", counterSaleRateLimit, async (req, res) => {
  const parsed = z.object({ ticketId: id.optional() }).safeParse(req.body ?? {});
  if (!parsed.success || !id.safeParse(req.params.id).success) return res.status(404).json({ error: "Sale not found" });
  try {
    const { returned } = await undoCounterSale(req.user!, req.params.id, parsed.data.ticketId ?? null);
    return res.json({ returned, sale: await loadCounterSale(req.user!, req.params.id) });
  } catch (error) {
    return sendCounterError(res, error);
  }
});

export default router;
