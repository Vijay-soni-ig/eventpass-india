import { randomBytes } from "node:crypto";
import { Prisma, type ExpoPassStampMethod } from "@prisma/client";
import { isAfterLastDay, localDay } from "./eventDays";
import { prisma } from "./prisma";

/**
 * Expo Pass: a visitor collects one stamp at each stall, and enough stamps open the offers that exhibitors put up and
 * pay for themselves. There is no balance, no points and no money value.
 *
 * What keeps it honest: a stamp needs a ticket that was checked in at this event, on a day it runs, at the stall of a
 * confirmed exhibitor, once per stall, never at the visitor's own company, and a visitor's own scans are a minute
 * apart. Offers are given out by stall staff who scan the visitor's ticket, once per visitor.
 * Only the offer row is locked when an offer is given, and only the visitor's own row when a stamp is added.
 */
type Db = Prisma.TransactionClient | typeof prisma;

export const STAMP_CHOICES = { min: 2, max: 15 } as const;
export const MAX_OPEN_OFFERS = 3;
/** Friends (and being invited) can add at most this many stamps, and never replace visiting stalls. */
export const MAX_INVITE_STAMPS = 3;
export const SECONDS_BETWEEN_SCANS = 60;

export const newToken = () => randomBytes(16).toString("base64url");
const newInviteCode = () => randomBytes(6).toString("base64url");

export async function expoPassAllowed(db: Db = prisma): Promise<boolean> {
  const row = await db.platformSettings.findUnique({ where: { id: "singleton" }, select: { expoPassEnabled: true } });
  return row?.expoPassEnabled === true;
}

const passSelect = {
  enabled: true,
  stampsNeeded: true,
  event: { select: { id: true, title: true, status: true, startDate: true, endDate: true, timezone: true } },
} satisfies Prisma.ExpoPassSelect;
export type LivePass = Prisma.ExpoPassGetPayload<{ select: typeof passSelect }>;

/**
 * The event's pass while visitors can see it: switched on for the platform and the event, and the event is live. Leads
 * must be on too, because stall staff give offers out with the lead scanner.
 */
export async function livePass(eventId: string, db: Db = prisma): Promise<LivePass | null> {
  if (!(await expoPassAllowed(db))) return null;
  return db.expoPass.findFirst({
    where: {
      eventId,
      enabled: true,
      event: {
        status: { in: ["PUBLISHED", "PAUSED", "COMPLETED"] },
        archivedAt: null,
        moderationHeldAt: null,
        organizer: { suspended: false },
        moduleEnablements: { some: { moduleType: "LEADS", enabled: true } },
      },
    },
    select: passSelect,
  });
}

export type PassDay = "BEFORE" | "TODAY" | "OVER";
export function passDay(event: LivePass["event"], now: Date): PassDay {
  if (event.startDate && localDay(now, event.timezone) < event.startDate.toISOString().slice(0, 10)) return "BEFORE";
  // An event without dates never opens: nobody can say it runs today.
  if (!event.startDate) return "BEFORE";
  return isAfterLastDay(event.endDate ?? event.startDate, now, event.timezone) ? "OVER" : "TODAY";
}

/** The businesses with a confirmed place at the event, from an exhibition or directly. */
export function confirmedBusinessWhere(eventId: string): Prisma.ExhibitorBusinessWhereInput {
  return {
    suspended: false,
    OR: [
      { participations: { some: { status: "confirmed", exhibition: { eventId } } } },
      { eventParticipations: { some: { status: "CONFIRMED", eventId } } },
    ],
  };
}

/** A ticket that opened the door at this event and still counts. */
export const enteredTicketWhere = (eventId: string, userId?: string): Prisma.EventTicketWhereInput => ({
  eventId,
  ...(userId ? { userId } : {}),
  status: "USED",
  checkIns: { some: { eventId } },
});

export async function ensureHolder(eventId: string, userId: string, db: Db = prisma) {
  // Two opens at once: the second one keeps the first one's row.
  await db.expoPassHolder.createMany({ data: { eventId, userId, inviteCode: newInviteCode() }, skipDuplicates: true });
  return db.expoPassHolder.findUniqueOrThrow({ where: { eventId_userId: { eventId, userId } } });
}

export type Progress = { stalls: number; invites: number; total: number; needed: number; unlocked: boolean };

/** Stamps from stalls, plus one for each friend who came and one for having been invited, up to the limit. */
export async function passProgress(holder: { id: string; eventId: string; userId: string; invitedById: string | null }, needed: number, db: Db = prisma): Promise<Progress> {
  const { eventId, userId } = holder;
  const [stalls, friends, entered] = await Promise.all([
    db.expoPassStamp.count({ where: { holderId: holder.id } }),
    db.expoPassHolder.count({ where: { eventId, invitedById: userId, user: { eventTickets: { some: enteredTicketWhere(eventId) } } } }),
    holder.invitedById ? db.eventTicket.count({ where: enteredTicketWhere(eventId, userId) }) : 0,
  ]);
  const invites = Math.min(friends + (entered > 0 ? 1 : 0), MAX_INVITE_STAMPS, needed - 1);
  const total = stalls + invites;
  return { stalls, invites, total, needed, unlocked: total >= needed };
}

export type StampResult =
  | { kind: "stamped" | "already"; eventId: string; companyName: string }
  | { kind: "off" | "not_today" | "not_entered" | "own_stall" }
  | { kind: "wait"; seconds: number };

/** Puts one stamp on a visitor's pass, or says why not. Safe to call twice, or from two phones at once. */
export async function addStamp(input: { eventId: string; exhibitorBusinessId: string; userId: string; method: ExpoPassStampMethod; now?: Date }): Promise<StampResult> {
  const { eventId, exhibitorBusinessId, userId, method } = input;
  const now = input.now ?? new Date();
  const pass = await livePass(eventId);
  if (!pass) return { kind: "off" };
  const business = await prisma.exhibitorBusiness.findFirst({ where: { id: exhibitorBusinessId, ...confirmedBusinessWhere(eventId) }, select: { companyName: true } });
  if (!business) return { kind: "off" };
  const companyName = business.companyName ?? "this exhibitor";
  if (passDay(pass.event, now) !== "TODAY") return { kind: "not_today" };
  if (await prisma.exhibitorMembership.count({ where: { exhibitorBusinessId, userId, status: "active" } })) return { kind: "own_stall" };
  if (!(await prisma.eventTicket.count({ where: enteredTicketWhere(eventId, userId) }))) return { kind: "not_entered" };

  const holder = await ensureHolder(eventId, userId);
  return prisma.$transaction(async (tx) => {
    // One scan at a time for one visitor, so two quick scans can't both pass the wait.
    await tx.$queryRaw`SELECT "id" FROM "expo_pass_holders" WHERE "id" = ${holder.id} FOR UPDATE`;
    const same = await tx.expoPassStamp.findUnique({ where: { holderId_exhibitorBusinessId: { holderId: holder.id, exhibitorBusinessId } }, select: { id: true } });
    if (same) return { kind: "already" as const, eventId, companyName };
    if (method === "VISITOR_SCAN") {
      const last = await tx.expoPassStamp.findFirst({ where: { holderId: holder.id, method: "VISITOR_SCAN" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
      const seconds = last ? Math.ceil(SECONDS_BETWEEN_SCANS - (now.getTime() - last.createdAt.getTime()) / 1000) : 0;
      if (seconds > 0) return { kind: "wait" as const, seconds };
    }
    await tx.expoPassStamp.create({ data: { holderId: holder.id, eventId, exhibitorBusinessId, method, createdAt: now } });
    return { kind: "stamped" as const, eventId, companyName };
  });
}

const offerSelect = { id: true, title: true, details: true, quantity: true, stoppedAt: true, createdAt: true, _count: { select: { redemptions: true } } } satisfies Prisma.ExpoPassOfferSelect;

/** One exhibitor's offers with how often each was used, newest first. */
export async function offersOf(eventId: string, exhibitorBusinessId: string, db: Db = prisma) {
  const rows = await db.expoPassOffer.findMany({ where: { eventId, exhibitorBusinessId }, orderBy: { createdAt: "desc" }, select: offerSelect });
  return rows.map(({ _count, stoppedAt, ...offer }) => ({ ...offer, used: _count.redemptions, left: offer.quantity === null ? null : Math.max(0, offer.quantity - _count.redemptions), stopped: stoppedAt !== null }));
}

/** What stall staff see after scanning a visitor's ticket: the stamps, and which of their own offers can be given. */
export async function visitorAtStall(eventId: string, exhibitorBusinessId: string, userId: string) {
  const pass = await livePass(eventId);
  if (!pass || passDay(pass.event, new Date()) !== "TODAY") return null;
  const holder = await ensureHolder(eventId, userId);
  const [progress, offers, used] = await Promise.all([
    passProgress(holder, pass.stampsNeeded),
    offersOf(eventId, exhibitorBusinessId),
    prisma.expoPassRedemption.findMany({ where: { userId, offer: { eventId, exhibitorBusinessId } }, select: { offerId: true } }),
  ]);
  const usedIds = new Set(used.map((row) => row.offerId));
  return {
    stamps: progress.total,
    needed: progress.needed,
    unlocked: progress.unlocked,
    offers: offers.filter((offer) => usedIds.has(offer.id) || (!offer.stopped && offer.left !== 0)).map((offer) => ({ id: offer.id, title: offer.title, details: offer.details, left: offer.left, used: usedIds.has(offer.id) })),
  };
}

export type RedeemResult = { kind: "given" | "already" | "none_left" | "not_found" | "not_unlocked" | "not_today" | "own_stall" };

/** Gives one offer to one visitor, once. The offer row is locked, so the last one can't be given twice. */
export async function redeemOffer(input: { eventId: string; exhibitorBusinessId: string; offerId: string; userId: string; redeemedById: string; now?: Date }): Promise<RedeemResult> {
  const { eventId, exhibitorBusinessId, offerId, userId, redeemedById } = input;
  return prisma.$transaction(async (tx) => {
    const pass = await livePass(eventId, tx);
    if (!pass) return { kind: "not_found" as const };
    if (passDay(pass.event, input.now ?? new Date()) !== "TODAY") return { kind: "not_today" as const };
    if (await tx.exhibitorMembership.count({ where: { exhibitorBusinessId, userId, status: "active" } })) return { kind: "own_stall" as const };
    const holder = await ensureHolder(eventId, userId, tx);
    if (!(await passProgress(holder, pass.stampsNeeded, tx)).unlocked) return { kind: "not_unlocked" as const };
    await tx.$queryRaw`SELECT "id" FROM "expo_pass_offers" WHERE "id" = ${offerId} FOR UPDATE`;
    const offer = await tx.expoPassOffer.findFirst({ where: { id: offerId, eventId, exhibitorBusinessId }, select: offerSelect });
    if (!offer) return { kind: "not_found" as const };
    if (await tx.expoPassRedemption.findUnique({ where: { offerId_userId: { offerId, userId } }, select: { id: true } })) return { kind: "already" as const };
    if (offer.stoppedAt || (offer.quantity !== null && offer._count.redemptions >= offer.quantity)) return { kind: "none_left" as const };
    await tx.expoPassRedemption.create({ data: { offerId, userId, redeemedById } });
    return { kind: "given" as const };
  });
}

/** Remembers who invited a visitor. Only counts for somebody who had no ticket for this event yet, and only once. */
export async function claimInvite(eventId: string, userId: string, inviteCode: string): Promise<boolean> {
  if (!(await livePass(eventId))) return false;
  const inviter = await prisma.expoPassHolder.findFirst({ where: { eventId, inviteCode }, select: { userId: true, invitedById: true } });
  // Two people can't invite each other.
  if (!inviter || inviter.userId === userId || inviter.invitedById === userId) return false;
  if (await prisma.eventTicket.count({ where: { eventId, userId } })) return false;
  const holder = await ensureHolder(eventId, userId);
  const { count } = await prisma.expoPassHolder.updateMany({ where: { id: holder.id, invitedById: null }, data: { invitedById: inviter.userId } });
  return count > 0;
}

/** What a public event page says about the pass, or null when there is nothing to say. */
export async function publicPass(eventId: string) {
  const pass = await livePass(eventId);
  if (!pass || passDay(pass.event, new Date()) === "OVER") return null;
  const offers = await prisma.expoPassOffer.findMany({ where: { eventId, stoppedAt: null, business: confirmedBusinessWhere(eventId) }, orderBy: { createdAt: "asc" }, take: 6, select: { id: true, title: true, business: { select: { companyName: true } } } });
  return { stampsNeeded: pass.stampsNeeded, offers: offers.map(({ business, ...offer }) => ({ ...offer, companyName: business.companyName })) };
}
