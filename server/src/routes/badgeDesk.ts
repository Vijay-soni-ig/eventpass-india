import { createHash, randomBytes } from "crypto";
import { Router } from "express";
import { z } from "zod";
import { logAudit } from "../lib/audit";
import { renderBadgesPdf } from "../lib/badgePdf";
import { isAfterLastDay } from "../lib/eventDays";
import { getEventTicketByQrPayload } from "../lib/eventTicketIssuance";
import { lockedEventRoute, moduleEnabled, reply } from "../lib/lockedEventRoute";
import { prisma } from "../lib/prisma";
import { BADGE_TICKET, ticketBadge } from "../lib/ticketBadges";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { badgeDeskRateLimit, badgeDeskSettingsRateLimit } from "../middleware/rateLimit";

/**
 * Self-service badge desk: a screen with a printer where a visitor scans their ticket and takes their name badge. Nobody
 * stands beside it, so it must not be signed in as the organizer. The secret in its link opens this one thing: a badge
 * for somebody who holds a valid ticket's QR code, once. It checks nobody in; that stays with the staff at the gate.
 */

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The desk behind a link, while it still works. */
async function openDesk(token: string) {
  const desk = await prisma.eventBadgeDesk.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true, name: true,
      event: {
        select: {
          id: true, title: true, status: true, archivedAt: true, startDate: true, endDate: true, timezone: true,
          moduleEnablements: { where: { moduleType: "CHECK_IN", enabled: true }, select: { id: true } },
        },
      },
    },
  });
  if (!desk) return null;
  const { event } = desk;
  const works = event.status === "PUBLISHED" && !event.archivedAt && event.moduleEnablements.length > 0
    && !isAfterLastDay(event.endDate ?? event.startDate, new Date(), event.timezone);
  return works ? desk : null;
}

const DESK_OFF = { error: { code: "DESK_OFF", message: "This badge desk is switched off." } };
const token = z.string().trim().min(20).max(100);

const router = Router();

/** What the desk shows before anybody scans. */
router.post("/open", badgeDeskRateLimit, async (req, res) => {
  const parsed = z.object({ token }).strict().safeParse(req.body);
  const desk = parsed.success ? await openDesk(parsed.data.token) : null;
  if (!desk) return res.status(404).json(DESK_OFF);
  await prisma.eventBadgeDesk.updateMany({ where: { id: desk.id }, data: { lastSeenAt: new Date() } });
  return res.json({ desk: desk.name, event: desk.event.title });
});

router.post("/print", badgeDeskRateLimit, async (req, res) => {
  const parsed = z.object({ token, qrPayload: z.string().trim().min(10).max(4096) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: { code: "NOT_A_TICKET", message: "That is not an ExhibitTix ticket. Scan the QR code of your ticket." } });
  const desk = await openDesk(parsed.data.token);
  if (!desk) return res.status(404).json(DESK_OFF);

  const found = await getEventTicketByQrPayload(parsed.data.qrPayload);
  const ticket = found && await prisma.eventTicket.findFirst({
    where: { id: found.id, eventId: desk.event.id },
    select: { ...BADGE_TICKET, status: true, eventTicketOrder: { select: { ...BADGE_TICKET.eventTicketOrder.select, status: true } } },
  });
  if (!found) return res.status(404).json({ error: { code: "NOT_A_TICKET", message: "That is not an ExhibitTix ticket. Scan the QR code of your ticket." } });
  if (!ticket) return res.status(409).json({ error: { code: "OTHER_EVENT", message: `This ticket is for another event, not ${desk.event.title}.` } });
  if ((ticket.status !== "ACTIVE" && ticket.status !== "USED") || ticket.eventTicketOrder.status !== "PAID") {
    return res.status(409).json({ error: { code: "NOT_VALID", message: "This ticket can't be used any more. Please ask the staff." } });
  }

  // Taken before the badge is made, so two desks can't print the same one.
  const { count } = await prisma.eventBadgePrint.createMany({ data: { eventTicketId: ticket.id, deskId: desk.id }, skipDuplicates: true });
  if (count === 0) return res.status(409).json({ error: { code: "PRINTED", message: "This badge was printed already. The staff can print it again." } });
  try {
    const pdf = await renderBadgesPdf([ticketBadge(ticket, desk.event.title)], "label");
    await prisma.eventBadgeDesk.updateMany({ where: { id: desk.id }, data: { lastSeenAt: new Date() } });
    res.setHeader("Cache-Control", "no-store");
    return res.json({ name: ticket.attendeeName, pdf: pdf.toString("base64") });
  } catch (err) {
    await prisma.eventBadgePrint.deleteMany({ where: { eventTicketId: ticket.id } });
    throw err;
  }
});

export default router;

// ---------- Organizer ----------
export const organizerBadgeDeskRouter = Router();
organizerBadgeDeskRouter.use(requireAuth, requireOrganizerAccess);

const MOST_DESKS = 20;

organizerBadgeDeskRouter.get("/:eventId", lockedEventRoute("scanner:use", async ({ tx, event }) => {
  const desks = await tx.eventBadgeDesk.findMany({
    where: { eventId: event.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, lastSeenAt: true, _count: { select: { prints: true } } },
  });
  return reply(200, { desks: desks.map(({ _count, ...desk }) => ({ ...desk, printed: _count.prints })) });
}));

organizerBadgeDeskRouter.post("/:eventId", badgeDeskSettingsRateLimit, lockedEventRoute("event:update", async ({ tx, event, req }) => {
  const parsed = z.object({ name: z.string().trim().min(1, "Give the desk a name, for example Gate 1").max(60) }).strict().safeParse(req.body);
  if (!parsed.success) return reply(400, { error: parsed.error.issues[0].message });
  if (!(await moduleEnabled(tx, event.id, "CHECK_IN"))) return reply(409, { error: "Turn on Check-in in the event's settings first" });
  if (await tx.eventBadgeDesk.count({ where: { eventId: event.id } }) >= MOST_DESKS) return reply(409, { error: `An event can have ${MOST_DESKS} badge desks. Remove one first.` });
  const secret = randomBytes(24).toString("base64url");
  const desk = await tx.eventBadgeDesk.create({ data: { eventId: event.id, name: parsed.data.name, tokenHash: hashToken(secret), createdById: req.user!.id }, select: { id: true, name: true } });
  // The secret is not kept, so this is the only time it can be read.
  return reply(201, { desk, token: secret }, () => logAudit({ actorUserId: req.user!.id, action: "EVENT_BADGE_DESK_ADDED", entityType: "Event", entityId: event.id, metadata: { deskId: desk.id, name: desk.name } }));
}));

/** The link stops working at once. What was printed stays recorded, so no second badge comes out of another desk. */
organizerBadgeDeskRouter.delete("/:eventId/:deskId", badgeDeskSettingsRateLimit, lockedEventRoute("event:update", async ({ tx, event, req }) => {
  const { count } = await tx.eventBadgeDesk.deleteMany({ where: { id: req.params.deskId, eventId: event.id } });
  if (count === 0) return reply(404, { error: "Badge desk not found" });
  return reply(204, undefined, () => logAudit({ actorUserId: req.user!.id, action: "EVENT_BADGE_DESK_REMOVED", entityType: "Event", entityId: event.id, metadata: { deskId: req.params.deskId } }));
}));
