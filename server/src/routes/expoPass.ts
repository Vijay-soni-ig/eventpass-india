import { Router } from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { exhibitorBusinessIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import {
  addStamp, claimInvite, confirmedBusinessWhere, enteredTicketWhere, ensureHolder, expoPassAllowed, livePass, MAX_INVITE_STAMPS, MAX_OPEN_OFFERS, newToken,
  offersOf, passDay, passProgress, redeemOffer, STAMP_CHOICES, visitorAtStall,
} from "../lib/expoPass";
import { lockedEventRoute, moduleEnabled, reply } from "../lib/lockedEventRoute";
import { prisma } from "../lib/prisma";
import { requireAuth, requireExhibitorBusinessAccess, requireOrganizerAccess } from "../middleware/auth";
import { expoPassStampRateLimit, expoPassWriteRateLimit } from "../middleware/rateLimit";
import { publicEventUrl } from "./sitemap";

/** Expo Pass: the organizer switches it on, exhibitors add offers and hang up a QR sign, visitors collect stamps. */

// ---------- Organizer ----------
export const organizerExpoPassRouter = Router();
organizerExpoPassRouter.use(requireAuth, requireOrganizerAccess);

organizerExpoPassRouter.get("/:eventId", lockedEventRoute("event:view", async ({ tx, event }) => {
  const [available, pass, leadsOn, exhibitors, visitors, stamps, offers] = await Promise.all([
    expoPassAllowed(tx),
    tx.expoPass.findUnique({ where: { eventId: event.id }, select: { enabled: true, stampsNeeded: true } }),
    moduleEnabled(tx, event.id, "LEADS"),
    tx.exhibitorBusiness.count({ where: confirmedBusinessWhere(event.id) }),
    tx.expoPassHolder.count({ where: { eventId: event.id, stamps: { some: {} } } }),
    tx.expoPassStamp.count({ where: { eventId: event.id } }),
    tx.expoPassOffer.findMany({
      where: { eventId: event.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, title: true, details: true, quantity: true, stoppedAt: true, business: { select: { companyName: true } }, _count: { select: { redemptions: true } } },
    }),
  ]);
  return reply(200, {
    available, leadsOn, exhibitors, visitors, stamps,
    enabled: pass?.enabled ?? false,
    stampsNeeded: pass?.stampsNeeded ?? null,
    offers: offers.map(({ business, _count, stoppedAt, ...offer }) => ({ ...offer, companyName: business.companyName, used: _count.redemptions, stopped: stoppedAt !== null })),
  });
}));

const passInput = z.object({
  enabled: z.boolean(),
  stampsNeeded: z.number().int().min(STAMP_CHOICES.min, `Ask for at least ${STAMP_CHOICES.min} stamps`).max(STAMP_CHOICES.max, `Ask for at most ${STAMP_CHOICES.max} stamps`),
}).strict();

organizerExpoPassRouter.put("/:eventId", expoPassWriteRateLimit, lockedEventRoute("event:update", async ({ tx, event, req }) => {
  const parsed = passInput.safeParse(req.body);
  if (!parsed.success) return reply(400, { error: parsed.error.issues[0]?.message ?? "Check what you typed" });
  const { enabled, stampsNeeded } = parsed.data;
  const before = await tx.expoPass.findUnique({ where: { eventId: event.id }, select: { enabled: true, stampsNeeded: true } });
  if (enabled && !(await expoPassAllowed(tx))) return reply(409, { error: "Expo Pass is not available right now." });
  if (enabled && !(await moduleEnabled(tx, event.id, "LEADS"))) return reply(409, { error: "Turn on Leads for this event first. Exhibitors use its scanner to give out offers." });
  // Visitors who already collect were promised a number; it can only get easier.
  if (before && stampsNeeded > before.stampsNeeded && (await tx.expoPassStamp.count({ where: { eventId: event.id } })) > 0) {
    return reply(409, { error: `Visitors already collect for ${before.stampsNeeded} stamps. You can ask for fewer now, not more.` });
  }
  await tx.expoPass.upsert({ where: { eventId: event.id }, create: { eventId: event.id, enabled, stampsNeeded }, update: { enabled, stampsNeeded } });
  return reply(200, { enabled, stampsNeeded }, () => logAudit({ actorUserId: req.user!.id, action: "expoPass.updated", entityType: "Event", entityId: event.id, metadata: { enabled, stampsNeeded, before } }));
}));

organizerExpoPassRouter.post("/:eventId/offers/:offerId/stop", expoPassWriteRateLimit, lockedEventRoute("event:update", async ({ tx, event, req }) => {
  const { count } = await tx.expoPassOffer.updateMany({ where: { id: req.params.offerId, eventId: event.id, stoppedAt: null }, data: { stoppedAt: new Date() } });
  if (count === 0) return reply(404, { error: "This offer is already stopped." });
  return reply(200, { ok: true }, () => logAudit({ actorUserId: req.user!.id, action: "expoPass.offer_stopped", entityType: "ExpoPassOffer", entityId: req.params.offerId, metadata: { eventId: event.id, by: "organizer" } }));
}));

// ---------- Exhibitor ----------
export const exhibitorExpoPassRouter = Router();
exhibitorExpoPassRouter.use(requireAuth, requireExhibitorBusinessAccess);

const place = z.object({ eventId: z.string().uuid(), exhibitorBusinessId: z.string().min(1).max(64) });

/** The business, when this person may act for it and it has a confirmed place at an event whose pass is live. */
async function stallScope(req: Express.Request & { body?: unknown; query?: unknown }, permission: "lead:capture" | "exhibitorBusiness:manage", from: unknown) {
  const parsed = place.safeParse(from);
  if (!parsed.success) return null;
  const { eventId, exhibitorBusinessId } = parsed.data;
  if (!(await exhibitorBusinessIdsWithPermission(req.user!, permission)).includes(exhibitorBusinessId)) return null;
  const pass = await livePass(eventId);
  if (!pass) return null;
  const business = await prisma.exhibitorBusiness.findFirst({ where: { id: exhibitorBusinessId, ...confirmedBusinessWhere(eventId) }, select: { companyName: true } });
  return business ? { eventId, exhibitorBusinessId, pass, companyName: business.companyName } : null;
}
const NOT_HERE = { error: "This event has no Expo Pass for your company." };

async function signFor(eventId: string, exhibitorBusinessId: string) {
  await prisma.expoPassSign.createMany({ data: { eventId, exhibitorBusinessId, token: newToken() }, skipDuplicates: true });
  const { token } = await prisma.expoPassSign.findUniqueOrThrow({ where: { eventId_exhibitorBusinessId: { eventId, exhibitorBusinessId } }, select: { token: true } });
  const link = new URL(`/stamp/${token}`, publicEventUrl(eventId)).toString();
  return { link, qrImage: await QRCode.toDataURL(link, { errorCorrectionLevel: "M", margin: 1, width: 640 }) };
}

/** The events where one of my companies has a place and the pass is on. */
exhibitorExpoPassRouter.get("/", async (req, res) => {
  if (!(await expoPassAllowed())) return res.json({ places: [] });
  const [ids, managed] = await Promise.all([exhibitorBusinessIdsWithPermission(req.user!, "lead:capture"), exhibitorBusinessIdsWithPermission(req.user!, "exhibitorBusiness:manage")]);
  const businesses = await prisma.exhibitorBusiness.findMany({
    where: { id: { in: ids }, suspended: false },
    select: {
      id: true, companyName: true,
      participations: { where: { status: "confirmed" }, select: { exhibition: { select: { eventId: true } }, stalls: { select: { code: true } } } },
      eventParticipations: { where: { status: "CONFIRMED" }, select: { eventId: true } },
    },
  });
  const wanted = businesses.flatMap((business) => [
    ...business.participations.flatMap((row) => (row.exhibition.eventId ? [{ business, eventId: row.exhibition.eventId, stallCodes: row.stalls.flatMap((stall) => (stall.code ? [stall.code] : [])) }] : [])),
    ...business.eventParticipations.map((row) => ({ business, eventId: row.eventId, stallCodes: [] as string[] })),
  ]);
  const places = await Promise.all(wanted.map(async ({ business, eventId, stallCodes }) => {
    const pass = await livePass(eventId);
    const day = pass && passDay(pass.event, new Date());
    if (!pass || day === "OVER") return null;
    return { eventId, eventTitle: pass.event.title, startDate: pass.event.startDate, endDate: pass.event.endDate, exhibitorBusinessId: business.id, companyName: business.companyName, stallCodes, canManage: managed.includes(business.id) };
  }));
  return res.json({ places: places.filter((row) => row !== null).sort((a, b) => Number(a.startDate) - Number(b.startDate)) });
});

exhibitorExpoPassRouter.get("/place", async (req, res) => {
  const scope = await stallScope(req, "lead:capture", { eventId: req.query.eventId, exhibitorBusinessId: req.query.exhibitorBusinessId });
  if (!scope) return res.status(404).json(NOT_HERE);
  const [sign, offers, stamps] = await Promise.all([
    signFor(scope.eventId, scope.exhibitorBusinessId),
    offersOf(scope.eventId, scope.exhibitorBusinessId),
    prisma.expoPassStamp.count({ where: { eventId: scope.eventId, exhibitorBusinessId: scope.exhibitorBusinessId } }),
  ]);
  return res.json({ stampsNeeded: scope.pass.stampsNeeded, maxOffers: MAX_OPEN_OFFERS, sign, offers, stamps });
});

/** For when a photo of the sign got around: every printed copy of the old code stops working. */
exhibitorExpoPassRouter.post("/new-sign", expoPassWriteRateLimit, async (req, res) => {
  const scope = await stallScope(req, "exhibitorBusiness:manage", req.body);
  if (!scope) return res.status(404).json(NOT_HERE);
  const { eventId, exhibitorBusinessId } = scope;
  const token = newToken();
  await prisma.expoPassSign.upsert({ where: { eventId_exhibitorBusinessId: { eventId, exhibitorBusinessId } }, create: { eventId, exhibitorBusinessId, token }, update: { token } });
  await logAudit({ actorUserId: req.user!.id, action: "expoPass.sign_replaced", entityType: "ExhibitorBusiness", entityId: exhibitorBusinessId, metadata: { eventId } });
  return res.json({ sign: await signFor(eventId, exhibitorBusinessId) });
});

const offerInput = place.extend({
  title: z.string().trim().min(3, "Say what the visitor gets").max(80, "Keep it under 80 letters"),
  details: z.string().trim().max(200, "Keep the details under 200 letters").optional().transform((value) => value || null),
  quantity: z.number().int().min(1, "At least 1 visitor").max(100_000, "At most 1,00,000 visitors").nullable().default(null),
}).strict();

exhibitorExpoPassRouter.post("/offers", expoPassWriteRateLimit, async (req, res) => {
  const parsed = offerInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check what you typed" });
  const { title, details, quantity, ...where } = parsed.data;
  const scope = await stallScope(req, "exhibitorBusiness:manage", where);
  if (!scope) return res.status(404).json(NOT_HERE);
  if (passDay(scope.pass.event, new Date()) === "OVER") return res.status(409).json({ error: "This event is over." });
  const offer = await prisma.$transaction(async (tx) => {
    // The business row is the queue: two people adding at once can't pass the limit.
    await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${where.exhibitorBusinessId} FOR UPDATE`;
    if ((await tx.expoPassOffer.count({ where: { ...where, stoppedAt: null } })) >= MAX_OPEN_OFFERS) return null;
    return tx.expoPassOffer.create({ data: { ...where, title, details, quantity, createdById: req.user!.id }, select: { id: true } });
  });
  if (!offer) return res.status(409).json({ error: `You can have ${MAX_OPEN_OFFERS} offers at a time. Stop one first.` });
  await logAudit({ actorUserId: req.user!.id, action: "expoPass.offer_added", entityType: "ExpoPassOffer", entityId: offer.id, metadata: { ...where, title, quantity } });
  return res.status(201).json({ id: offer.id });
});

exhibitorExpoPassRouter.post("/offers/:offerId/stop", expoPassWriteRateLimit, async (req, res) => {
  const ids = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitorBusiness:manage");
  const { count } = await prisma.expoPassOffer.updateMany({ where: { id: req.params.offerId, exhibitorBusinessId: { in: ids }, stoppedAt: null }, data: { stoppedAt: new Date() } });
  if (count === 0) return res.status(404).json({ error: "This offer is already stopped." });
  await logAudit({ actorUserId: req.user!.id, action: "expoPass.offer_stopped", entityType: "ExpoPassOffer", entityId: req.params.offerId, metadata: { by: "exhibitor" } });
  return res.json({ ok: true });
});

const REDEEM_REFUSED: Record<string, { status: number; error: string }> = {
  already: { status: 409, error: "This visitor has already used this offer." },
  none_left: { status: 409, error: "This offer has run out or was stopped." },
  not_found: { status: 404, error: "Offer not found." },
  not_unlocked: { status: 409, error: "This visitor doesn't have enough stamps yet." },
  not_today: { status: 409, error: "Offers can only be given on the days of the event." },
  own_stall: { status: 409, error: "Your own team can't use your offers." },
};

/** Stall staff scanned the visitor's ticket and hand over the offer. The ticket decides who the visitor is. */
exhibitorExpoPassRouter.post("/redeem", expoPassStampRateLimit, async (req, res) => {
  const parsed = place.extend({ offerId: z.string().uuid(), ticketId: z.string().uuid() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Scan the visitor's ticket again." });
  const { eventId, exhibitorBusinessId, offerId, ticketId } = parsed.data;
  if (!(await stallScope(req, "lead:capture", { eventId, exhibitorBusinessId }))) return res.status(404).json(NOT_HERE);
  const ticket = await prisma.eventTicket.findFirst({ where: { ...enteredTicketWhere(eventId), id: ticketId }, select: { userId: true } });
  if (!ticket) return res.status(404).json({ error: "This ticket hasn't entered the event." });
  const result = await redeemOffer({ eventId, exhibitorBusinessId, offerId, userId: ticket.userId, redeemedById: req.user!.id });
  if (result.kind !== "given") {
    const refused = REDEEM_REFUSED[result.kind];
    return res.status(refused.status).json({ error: refused.error });
  }
  await logAudit({ actorUserId: req.user!.id, action: "expoPass.offer_given", entityType: "ExpoPassOffer", entityId: offerId, metadata: { eventId, exhibitorBusinessId, ticketId } });
  return res.json({ expoPass: await visitorAtStall(eventId, exhibitorBusinessId, ticket.userId) });
});

// ---------- Visitor ----------
export const expoPassRouter = Router();
expoPassRouter.use(requireAuth);

const STAMP_REFUSED: Record<string, { status: number; code: string; error: string }> = {
  off: { status: 404, code: "OFF", error: "This code doesn't work any more. Ask at the stall for the new one." },
  not_today: { status: 409, code: "NOT_TODAY", error: "Stamps can only be collected on the days of the event." },
  not_entered: { status: 409, code: "NOT_ENTERED", error: "Get your ticket scanned at the entrance first, then scan this code again." },
  own_stall: { status: 409, code: "OWN_STALL", error: "This is your own company's stall, so it doesn't count for your pass." },
};

expoPassRouter.post("/stamp", expoPassStampRateLimit, async (req, res) => {
  const parsed = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }).strict().safeParse(req.body);
  const sign = parsed.success ? await prisma.expoPassSign.findUnique({ where: { token: parsed.data.token }, select: { eventId: true, exhibitorBusinessId: true } }) : null;
  const result = sign ? await addStamp({ ...sign, userId: req.user!.id, method: "VISITOR_SCAN" }) : { kind: "off" as const };
  if (result.kind === "wait") return res.status(429).json({ code: "WAIT", seconds: result.seconds, error: `One stall at a time. Scan again in ${result.seconds} seconds.` });
  if (result.kind !== "stamped" && result.kind !== "already") {
    const { status, code, error } = STAMP_REFUSED[result.kind];
    return res.status(status).json({ code, error, eventId: result.kind === "off" ? undefined : sign?.eventId });
  }
  return res.json({ stamped: result.kind === "stamped", eventId: result.eventId, companyName: result.companyName });
});

expoPassRouter.get("/:eventId", async (req, res) => {
  const { eventId } = req.params;
  const userId = req.user!.id;
  const pass = z.string().uuid().safeParse(eventId).success ? await livePass(eventId) : null;
  // The pass belongs to people who come: a ticket for this event, used or not.
  const ticket = pass && (await prisma.eventTicket.findFirst({ where: { eventId, userId, status: { in: ["ACTIVE", "USED"] } }, orderBy: { status: "desc" }, select: { id: true } }));
  if (!pass || !ticket) return res.status(404).json({ error: "No Expo Pass here" });
  const holder = await ensureHolder(eventId, userId);
  const [progress, entered, stamps, offers, used] = await Promise.all([
    passProgress(holder, pass.stampsNeeded),
    prisma.eventTicket.findFirst({ where: enteredTicketWhere(eventId, userId), select: { id: true } }),
    prisma.expoPassStamp.findMany({ where: { holderId: holder.id }, orderBy: { createdAt: "asc" }, select: { createdAt: true, business: { select: { id: true, companyName: true, logoUrl: true } } } }),
    prisma.expoPassOffer.findMany({
      where: { eventId, business: confirmedBusinessWhere(eventId) },
      orderBy: { createdAt: "asc" },
      select: { id: true, title: true, details: true, quantity: true, stoppedAt: true, exhibitorBusinessId: true, _count: { select: { redemptions: true } }, business: { select: { companyName: true, participations: { where: { exhibition: { eventId } }, select: { stalls: { select: { code: true } } } } } } },
    }),
    prisma.expoPassRedemption.findMany({ where: { userId, offer: { eventId } }, select: { offerId: true } }),
  ]);
  const usedIds = new Set(used.map((row) => row.offerId));
  return res.json({
    event: { id: eventId, title: pass.event.title, startDate: pass.event.startDate, endDate: pass.event.endDate },
    ticketId: entered?.id ?? ticket.id,
    day: passDay(pass.event, new Date()),
    entered: entered !== null,
    progress,
    inviteCode: holder.inviteCode,
    maxInviteStamps: Math.min(MAX_INVITE_STAMPS, pass.stampsNeeded - 1),
    stamps: stamps.map(({ business, createdAt }) => ({ exhibitorBusinessId: business.id, companyName: business.companyName, logoUrl: business.logoUrl, at: createdAt })),
    offers: offers.flatMap(({ _count, business, stoppedAt, quantity, exhibitorBusinessId: _business, ...offer }) => {
      const isUsed = usedIds.has(offer.id);
      const left = quantity === null ? null : Math.max(0, quantity - _count.redemptions);
      if (!isUsed && (stoppedAt || left === 0)) return [];
      return [{ ...offer, left, used: isUsed, companyName: business.companyName, stallCodes: business.participations.flatMap((row) => row.stalls.flatMap((stall) => (stall.code ? [stall.code] : []))) }];
    }),
  });
});

/** Someone came through a friend's link. Silent when it doesn't count: buying the ticket matters more. */
expoPassRouter.post("/:eventId/invite", expoPassWriteRateLimit, async (req, res) => {
  const parsed = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{8}$/) }).strict().safeParse(req.body);
  if (!parsed.success || !z.string().uuid().safeParse(req.params.eventId).success) return res.json({ counted: false });
  return res.json({ counted: await claimInvite(req.params.eventId, req.user!.id, parsed.data.code) });
});
