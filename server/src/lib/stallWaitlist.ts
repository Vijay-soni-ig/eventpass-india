import { prisma } from "./prisma";
import { lockStallForUpdate } from "./stallReservationExpiry";
import { holdIsActive } from "./stallHolds";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * Stall waitlist.
 *
 * An approved exhibitor can queue for a stall that is reserved by, or held for, someone else. When the stall is free
 * again (a reservation expired or was cancelled, a hold ran out or was released) the first exhibitor in line is
 * offered it as a 24-hour organizer-style hold: only they can reserve it, they are notified, and if the hold lapses
 * unclaimed the next in line gets their turn. There is no separate "offer" state on the stall; the hold is the offer.
 *
 * Offers are made by a sweep (`processStallWaitlist`) that runs whenever stall availability is read and after a
 * participation is cancelled, so no stall release path has to know about the waitlist.
 */

export const MAX_WAITLIST_ENTRIES = 5;
export const WAITLIST_OFFER_HOURS = 24;
const WAITLIST_OFFER_MS = WAITLIST_OFFER_HOURS * 60 * 60 * 1000;

export const WAITLIST_NOTE = "Waitlist offer";

export type JoinWaitlistResult =
  | { kind: "joined"; position: number }
  | { kind: "stall_not_found" }
  | { kind: "not_approved" }
  | { kind: "own_stall" }
  | { kind: "available_now" }
  | { kind: "limit_reached" };

/** Where an entry stands: 1 = next in line. Offered entries count as the front. */
async function queuePosition(stallId: string, participationId: string): Promise<number> {
  const entry = await prisma.stallWaitlistEntry.findUnique({ where: { stallId_participationId: { stallId, participationId } } });
  if (!entry) return 0;
  if (entry.status === "offered") return 1;
  const ahead = await prisma.stallWaitlistEntry.count({
    where: { stallId, status: "waiting", createdAt: { lt: entry.createdAt }, participation: { status: { notIn: ["cancelled", "rejected", "confirmed"] } } },
  });
  return ahead + 1;
}

/** Puts an approved participation at the back of the queue for a stall that someone else has. */
export async function joinStallWaitlist(participation: { id: string; exhibitionId: string; status: string }, stallId: string): Promise<JoinWaitlistResult> {
  const stall = await prisma.stall.findFirst({
    where: { id: stallId, exhibitionId: participation.exhibitionId },
    select: { id: true, status: true, exhibitionExhibitorId: true, heldForId: true, heldUntil: true },
  });
  if (!stall) return { kind: "stall_not_found" };
  if (stall.exhibitionExhibitorId === participation.id) return { kind: "own_stall" };
  if (participation.status !== "approved") return { kind: "not_approved" };
  const heldForMe = holdIsActive(stall) && stall.heldForId === participation.id;
  const takenByOthers = stall.status !== "available" || (holdIsActive(stall) && stall.heldForId !== participation.id);
  if (!takenByOthers || heldForMe) return { kind: "available_now" };

  const active = await prisma.stallWaitlistEntry.count({
    where: { participationId: participation.id, status: { in: ["waiting", "offered"] }, NOT: { stallId } },
  });
  if (active >= MAX_WAITLIST_ENTRIES) return { kind: "limit_reached" };

  const existing = await prisma.stallWaitlistEntry.findUnique({ where: { stallId_participationId: { stallId, participationId: participation.id } } });
  if (existing && (existing.status === "waiting" || existing.status === "offered")) {
    return { kind: "joined", position: await queuePosition(stallId, participation.id) };
  }
  // A fresh join (or a re-join after an earlier entry ended) always goes to the back of the line.
  await prisma.stallWaitlistEntry.upsert({
    where: { stallId_participationId: { stallId, participationId: participation.id } },
    create: { stallId, participationId: participation.id },
    update: { status: "waiting", offeredAt: null, createdAt: new Date() },
  });
  return { kind: "joined", position: await queuePosition(stallId, participation.id) };
}

/** Leaves the queue; if the exhibitor was holding an offer, the hold is dropped so the next in line gets it. */
export async function leaveStallWaitlist(participationId: string, stallId: string): Promise<boolean> {
  const entry = await prisma.stallWaitlistEntry.findUnique({ where: { stallId_participationId: { stallId, participationId } } });
  if (!entry || (entry.status !== "waiting" && entry.status !== "offered")) return false;
  await prisma.$transaction(async (tx) => {
    await tx.stallWaitlistEntry.update({ where: { id: entry.id }, data: { status: "cancelled" } });
    if (entry.status === "offered") {
      await tx.stall.updateMany({ where: { id: stallId, heldForId: participationId, status: "available" }, data: { heldForId: null, heldUntil: null, holdNote: null } });
    }
  });
  return true;
}

export interface WaitlistView {
  stallId: string;
  status: "waiting" | "offered";
  /** 1 = next in line. */
  position: number;
}

/** The participation's active queue entries. */
export async function listStallWaitlist(participationId: string): Promise<WaitlistView[]> {
  const entries = await prisma.stallWaitlistEntry.findMany({
    where: { participationId, status: { in: ["waiting", "offered"] } },
    orderBy: { createdAt: "asc" },
  });
  const views: WaitlistView[] = [];
  for (const entry of entries) {
    views.push({ stallId: entry.stallId, status: entry.status as "waiting" | "offered", position: await queuePosition(entry.stallId, participationId) });
  }
  return views;
}

/**
 * Settles offers for one exhibition: finishes entries whose offer was taken or lapsed, then offers every free,
 * un-held stall that has someone waiting to the first approved exhibitor in line. Safe to call at any time and
 * from concurrent requests; each stall is decided under its own row lock.
 */
export async function processStallWaitlist(exhibitionId: string): Promise<{ offered: number }> {
  const now = new Date();
  let offered = 0;

  // 1. Offers that were taken or have run out.
  const open = await prisma.stallWaitlistEntry.findMany({
    where: { status: "offered", stall: { exhibitionId } },
    include: { stall: { select: { id: true, status: true, exhibitionExhibitorId: true, heldForId: true, heldUntil: true } }, participation: { select: { status: true } } },
  });
  for (const entry of open) {
    const stall = entry.stall;
    if (stall.status === "reserved" && stall.exhibitionExhibitorId === entry.participationId) {
      await prisma.stallWaitlistEntry.update({ where: { id: entry.id }, data: { status: "fulfilled" } });
    } else if (stall.status === "available" && stall.heldForId === entry.participationId && holdIsActive(stall, now) && entry.participation.status === "approved") {
      continue; // still theirs to take (someone who took another stall or cancelled lets it go to the next)
    } else {
      await prisma.$transaction(async (tx) => {
        await tx.stallWaitlistEntry.update({ where: { id: entry.id }, data: { status: "expired" } });
        await tx.stall.updateMany({ where: { id: stall.id, heldForId: entry.participationId, status: "available" }, data: { heldForId: null, heldUntil: null, holdNote: null } });
      });
    }
  }

  // 2. Free stalls with a queue.
  const waiting = await prisma.stallWaitlistEntry.findMany({
    where: { status: "waiting", stall: { exhibitionId, status: "available" } },
    select: { stallId: true },
    distinct: ["stallId"],
  });
  for (const { stallId } of waiting) {
    const result = await prisma.$transaction(async (tx) => {
      const locked = await lockStallForUpdate(tx, stallId);
      if (!locked || locked.status !== "available" || holdIsActive(locked, now)) return null;
      const candidates = await tx.stallWaitlistEntry.findMany({
        where: { stallId, status: "waiting" },
        orderBy: { createdAt: "asc" },
        include: { participation: { select: { id: true, status: true } } },
      });
      // Anyone who is no longer an approved exhibitor without a stall (reserved elsewhere, cancelled...) is skipped.
      const next = candidates.find((c) => c.participation.status === "approved");
      if (!next) return null;
      const heldUntil = new Date(now.getTime() + WAITLIST_OFFER_MS);
      const held = await tx.stall.updateMany({
        where: { id: stallId, status: "available", exhibitionExhibitorId: null },
        data: { heldForId: next.participationId, heldUntil, holdNote: WAITLIST_NOTE },
      });
      if (held.count === 0) return null;
      await tx.stallWaitlistEntry.update({ where: { id: next.id }, data: { status: "offered", offeredAt: now } });
      const stall = await tx.stall.findUniqueOrThrow({ where: { id: stallId }, select: { code: true } });
      return { participationId: next.participationId, stallCode: stall.code ?? stallId.slice(0, 6) };
    });
    if (!result) continue;
    offered += 1;
    try {
      await enqueueNotificationIntent({
        eventKey: `stall-waitlist-offer:${stallId}:${result.participationId}:${now.getTime()}`,
        idempotencyKey: `stall-waitlist-offer:${stallId}:${result.participationId}:${now.getTime()}`,
        eventType: "STALL_WAITLIST_OFFER",
        entityType: "ExhibitionExhibitor",
        entityId: result.participationId,
        payload: { exhibitionId, stallId, stallLabel: `Stall ${result.stallCode}` },
      });
    } catch (error) {
      // The offer stands even if the notification could not be queued; the exhibitor sees it on the map.
      console.error("Could not queue the stall waitlist notification", error);
    }
  }
  return { offered };
}
