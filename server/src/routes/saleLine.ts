import { Router } from "express";
import { z } from "zod";
import { exhibitorBusinessIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { ENTRY_CODE_HOURS } from "../lib/entryCode";
import { lockedEventRoute, reply } from "../lib/lockedEventRoute";
import { prisma } from "../lib/prisma";
import { placesInside, saleLineState, ticketSale } from "../lib/saleLine";
import { holdIsActive } from "../lib/stallHolds";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { saleLineRateLimit, saleLineSettingsRateLimit } from "../middleware/rateLimit";

/** The waiting line of a busy sale (lib/saleLine.ts), and the organizer's switches for it. */

const router = Router();
router.use(requireAuth);

const askInput = z.object({ again: z.boolean().optional() }).strict();

/** Joins the line for tickets, or says where they are in it. Asked again and again while they wait. */
router.post("/tickets/:eventId", saleLineRateLimit, async (req, res) => {
  const parsed = askInput.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const event = await prisma.event.findFirst({
    where: { id: req.params.eventId, status: "PUBLISHED", visibility: "public", archivedAt: null, moduleEnablements: { some: { moduleType: "TICKETING", enabled: true } } },
    select: { id: true, ticketLineEnabled: true },
  });
  if (!event) return res.status(404).json({ error: "Event ticketing not found" });
  res.setHeader("Cache-Control", "private, no-store");
  if (!event.ticketLineEnabled) return res.json({ state: "none" });
  const { opensAt, soldOut } = await ticketSale(event.id);
  return res.json(await saleLineState({ eventId: event.id, kind: "TICKETS", holderKey: req.user!.id, userId: req.user!.id, opensAt, soldOut }, parsed.data));
});

/** The same for choosing a stall, one place per company. */
router.post("/stalls/:participationId", saleLineRateLimit, async (req, res) => {
  const parsed = askInput.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const businessIds = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitionExhibitor:manage");
  const participation = await prisma.exhibitionExhibitor.findFirst({
    where: { id: req.params.participationId, exhibitorBusinessId: { in: businessIds } },
    select: { id: true, status: true, exhibitorBusinessId: true, heldStalls: { select: { heldForId: true, heldUntil: true } }, exhibition: { select: { event: { select: { id: true, stallBookingOpensAt: true } } } } },
  });
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  res.setHeader("Cache-Control", "private, no-store");
  const event = participation.exhibition.event;
  const chooses = ["approved", "stall_reserved", "payment_pending"].includes(participation.status);
  // A stall the organizer keeps for them is theirs to take whenever they like.
  if (!event?.stallBookingOpensAt || !chooses || participation.heldStalls.some((stall) => holdIsActive(stall))) return res.json({ state: "none" });
  return res.json(await saleLineState({ eventId: event.id, kind: "STALLS", holderKey: participation.exhibitorBusinessId, userId: req.user!.id, opensAt: event.stallBookingOpensAt }, parsed.data));
});

export default router;

// ---------- Organizer ----------
export const organizerSaleLineRouter = Router();
organizerSaleLineRouter.use(requireAuth, requireOrganizerAccess);

const SETTINGS = { ticketLineEnabled: true, entryCodeHours: true, stallBookingOpensAt: true } as const;

organizerSaleLineRouter.get("/:eventId", lockedEventRoute("event:view", async ({ tx, event }) => {
  const now = new Date();
  const [settings, waiting, inside] = await Promise.all([
    tx.event.findUniqueOrThrow({ where: { id: event.id }, select: SETTINGS }),
    tx.saleLinePlace.groupBy({ by: ["kind"], where: { eventId: event.id, admittedAt: null, lastSeenAt: { gt: new Date(now.getTime() - 90_000) } }, _count: true }),
    tx.saleLinePlace.groupBy({ by: ["kind"], where: { eventId: event.id, finishedAt: null, admittedAt: { not: null }, expiresAt: { gt: now } }, _count: true }),
  ]);
  const count = (rows: Array<{ kind: string; _count: number }>, kind: string) => rows.find((row) => row.kind === kind)?._count ?? 0;
  const line = (kind: "TICKETS" | "STALLS") => ({ waiting: count(waiting, kind), choosing: count(inside, kind), places: placesInside(kind) });
  return reply(200, { ...settings, tickets: line("TICKETS"), stalls: line("STALLS") });
}));

const settingsInput = z.object({
  ticketLineEnabled: z.boolean(),
  entryCodeHours: z.union([z.literal(ENTRY_CODE_HOURS[0]), z.literal(ENTRY_CODE_HOURS[1])]).nullable(),
  stallBookingOpensAt: z.string().datetime({ offset: true }).nullable(),
}).partial().strict();

organizerSaleLineRouter.put("/:eventId", saleLineSettingsRateLimit, lockedEventRoute("event:update", async ({ tx, event, req }) => {
  const parsed = settingsInput.safeParse(req.body);
  if (!parsed.success) return reply(400, { error: parsed.error.issues[0]?.message ?? "Check what you typed" });
  const { stallBookingOpensAt: opensText, ...rest } = parsed.data;
  const before = await tx.event.findUniqueOrThrow({ where: { id: event.id }, select: { ...SETTINGS, startDate: true, endDate: true, exhibition: { select: { id: true } } } });
  const data: typeof rest & { stallBookingOpensAt?: Date | null } = rest;
  if (opensText !== undefined) {
    const opensAt = opensText === null ? null : new Date(opensText);
    if (opensAt && !before.exhibition) return reply(409, { error: "This event has no stalls to book." });
    if (opensAt && opensAt.getTime() !== before.stallBookingOpensAt?.getTime()) {
      if (opensAt <= new Date()) return reply(400, { error: "Choose a time that is still to come." });
      const lastDay = before.endDate ?? before.startDate;
      if (lastDay && opensAt.getTime() > lastDay.getTime() + 86_400_000) return reply(400, { error: "Stall booking has to open before the event is over." });
    }
    data.stallBookingOpensAt = opensAt;
  }
  const after = await tx.event.update({ where: { id: event.id }, data, select: SETTINGS });
  return reply(200, after, () => logAudit({
    actorUserId: req.user!.id, action: "saleLine.settings_updated", entityType: "Event", entityId: event.id,
    metadata: JSON.parse(JSON.stringify({ before: { ticketLineEnabled: before.ticketLineEnabled, entryCodeHours: before.entryCodeHours, stallBookingOpensAt: before.stallBookingOpensAt }, after })),
  }));
}));
