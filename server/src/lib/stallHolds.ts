import { Prisma } from "@prisma/client";

/**
 * Organizer holds. A held stall stays "available" in the database but only the participation it is held for can
 * reserve it; everyone else sees it as reserved. A hold with no end date lasts until the organizer releases it.
 */

export interface HoldFields {
  heldForId: string | null;
  heldUntil: Date | null;
}

/** Longest a hold may run, so a forgotten one cannot lock a stall for years. */
export const MAX_HOLD_DAYS = 120;

export function holdIsActive(stall: HoldFields, now: Date = new Date()): boolean {
  if (!stall.heldForId) return false;
  return stall.heldUntil === null || stall.heldUntil.getTime() > now.getTime();
}

/** Whether `participationId` may reserve a stall given its hold state. */
export function canReserveDespiteHold(stall: HoldFields, participationId: string, now: Date = new Date()): boolean {
  return !holdIsActive(stall, now) || stall.heldForId === participationId;
}

/** Prisma filter: stalls with no active hold (used wherever the public may see availability). */
export function notHeldWhere(now: Date = new Date()): Prisma.StallWhereInput {
  return { OR: [{ heldForId: null }, { heldUntil: { lte: now } }] };
}

/** Validates a requested hold end: in the future and within MAX_HOLD_DAYS. Returns an error message or null. */
export function holdEndProblem(heldUntil: Date, now: Date = new Date()): string | null {
  if (Number.isNaN(heldUntil.getTime())) return "Choose a valid end date for the hold.";
  if (heldUntil.getTime() <= now.getTime()) return "The hold must end in the future.";
  if (heldUntil.getTime() - now.getTime() > MAX_HOLD_DAYS * 24 * 60 * 60 * 1000) return `A hold can last at most ${MAX_HOLD_DAYS} days.`;
  return null;
}
