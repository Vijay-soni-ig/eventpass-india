import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * Paid homepage banner slots. The slider has SLOT_COUNT positions; position 1 is the first picture. A banner holds one
 * position for a run of days, either for all of India or for one city. Two banners clash when they want the same
 * position on overlapping days and their audiences overlap (all-India overlaps every city; two different cities do not).
 *
 * Rules live here (pure where possible) so the routes and the tests agree.
 */

export const SLOT_COUNT = 5;
/** A request must start at least this many whole days from today, so there is time to review and pay. */
export const MIN_LEAD_DAYS = 3;
/** How long an organizer has to pay once the banner is approved (or until it would start, if sooner). */
export const PAYMENT_WINDOW_HOURS = 48;
/** An approval that leaves less than this before the start is refused: there would be no time to pay. */
export const MIN_PAYMENT_NOTICE_HOURS = 6;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function isValidSlot(slot: unknown): slot is number {
  return Number.isInteger(slot) && (slot as number) >= 1 && (slot as number) <= SLOT_COUNT;
}

/** "  Ahmedabad " -> "Ahmedabad"; blank or "all" (any case) means all of India (null). */
export function normalizeCity(value: string | null | undefined): string | null {
  const city = (value ?? "").replace(/\s+/g, " ").trim();
  if (!city || city.toLowerCase() === "all" || city.toLowerCase() === "all india") return null;
  return city.slice(0, 120);
}

const sameCity = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "accent" }) === 0 || a.toLowerCase() === b.toLowerCase();

/** All-India overlaps every audience; a city overlaps all-India and itself. */
export function audiencesOverlap(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return true;
  return sameCity(a, b);
}

/** Inclusive on both ends: a banner ending on the 10th and one starting on the 10th share that day. */
export function windowsOverlap(a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }): boolean {
  return a.startsAt.getTime() <= b.endsAt.getTime() && b.startsAt.getTime() <= a.endsAt.getTime();
}

/** Calendar days a window covers, counting both the first and the last day. */
export function inclusiveDays(startsAt: Date, endsAt: Date): number {
  return Math.max(1, Math.round((endsAt.getTime() - startsAt.getTime() + 1) / DAY_MS));
}

export interface SlotRate {
  slot: number;
  perDayAllIndia: number;
  perDayCity: number;
}

export function ratePerDay(rate: SlotRate, targetCity: string | null): number {
  return targetCity === null ? rate.perDayAllIndia : rate.perDayCity;
}

export interface BannerQuote {
  slot: number;
  targetCity: string | null;
  days: number;
  ratePerDay: number;
  amount: number;
}

/** What a run costs: whole days times the day rate. Computed on the server; the browser only names the position. */
export function quoteBanner(rate: SlotRate, targetCity: string | null, startsAt: Date, endsAt: Date): BannerQuote {
  const days = inclusiveDays(startsAt, endsAt);
  const perDay = ratePerDay(rate, targetCity);
  return { slot: rate.slot, targetCity, days, ratePerDay: perDay, amount: round2(perDay * days) };
}

/** Message when the first day is too soon, or null. */
export function leadTimeError(startsAt: Date, now: Date = new Date()): string | null {
  const todayStart = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`).getTime();
  if (startsAt.getTime() < todayStart + MIN_LEAD_DAYS * DAY_MS) {
    return `Choose a start date at least ${MIN_LEAD_DAYS} days from today, so there is time to review the banner and pay for it.`;
  }
  return null;
}

/** When an approved banner must be paid for: 48 hours, but never after it would have started. */
export function paymentDeadline(approvedAt: Date, startsAt: Date): Date {
  return new Date(Math.min(approvedAt.getTime() + PAYMENT_WINDOW_HOURS * HOUR_MS, startsAt.getTime()));
}

/** True when an approval now still leaves the organizer time to pay. */
export function hasTimeToPay(approvedAt: Date, startsAt: Date): boolean {
  return startsAt.getTime() - approvedAt.getTime() >= MIN_PAYMENT_NOTICE_HOURS * HOUR_MS;
}

export interface HeldBanner {
  id: string;
  slot: number | null;
  targetCity: string | null;
  startsAt: Date;
  endsAt: Date;
}

/** The first banner in `held` that wants the same position at the same time for an overlapping audience. */
export function findClash(candidate: { slot: number; targetCity: string | null; startsAt: Date; endsAt: Date; excludeId?: string }, held: HeldBanner[]): HeldBanner | null {
  return (
    held.find(
      (other) =>
        other.id !== candidate.excludeId &&
        other.slot === candidate.slot &&
        windowsOverlap(candidate, other) &&
        audiencesOverlap(candidate.targetCity, other.targetCity),
    ) ?? null
  );
}

type Client = typeof prisma | Prisma.TransactionClient;

/** Banners that hold a position: paid and not over, or approved and still inside their payment window. */
export function heldBannerWhere(now: Date = new Date()): Prisma.HomepageBannerWhereInput {
  return {
    slot: { not: null },
    OR: [
      { status: "APPROVED", endsAt: { gt: now } },
      { status: "AWAITING_PAYMENT", payBy: { gt: now } },
    ],
  };
}

/** Held banners whose window touches [startsAt, endsAt]. */
export async function heldBannersBetween(client: Client, startsAt: Date, endsAt: Date, now: Date = new Date()): Promise<HeldBanner[]> {
  return client.homepageBanner.findMany({
    where: { AND: [heldBannerWhere(now), { startsAt: { lte: endsAt }, endsAt: { gte: startsAt } }] },
    select: { id: true, slot: true, targetCity: true, startsAt: true, endsAt: true },
  });
}

/** Serializes everything that decides who gets a position (approvals, payments), for the length of the transaction. */
export async function lockBannerSlots(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('homepage_banner_slots'))`;
}

/** Reads the price list. Always SLOT_COUNT rows, cheapest-first mistakes are the admin's to fix. */
export async function loadRates(client: Client = prisma): Promise<SlotRate[]> {
  const rows = await client.homepageBannerRate.findMany({ orderBy: { slot: "asc" } });
  return rows.map((r) => ({ slot: r.slot, perDayAllIndia: Number(r.perDayAllIndia), perDayCity: Number(r.perDayCity) }));
}

/** Moves banners whose payment window passed to EXPIRED, freeing their position. Safe to run any time, any number of times. */
export async function expireUnpaidBanners(now: Date = new Date(), client: Client = prisma): Promise<number> {
  const result = await client.homepageBanner.updateMany({
    where: { status: "AWAITING_PAYMENT", payBy: { lte: now } },
    data: { status: "EXPIRED" },
  });
  return result.count;
}

export interface SlotAvailability {
  slot: number;
  /** Price per day for this audience. */
  ratePerDay: number;
  days: number;
  amount: number;
  available: boolean;
  /** When a taken position frees up (the end of the banner holding it), if known. */
  takenUntil: Date | null;
}

/** For each position: what the run would cost and whether it is free for that audience and those days. */
export function slotAvailability(rates: SlotRate[], targetCity: string | null, startsAt: Date, endsAt: Date, held: HeldBanner[]): SlotAvailability[] {
  return rates.map((rate) => {
    const quote = quoteBanner(rate, targetCity, startsAt, endsAt);
    const clash = findClash({ slot: rate.slot, targetCity, startsAt, endsAt }, held);
    return { slot: rate.slot, ratePerDay: quote.ratePerDay, days: quote.days, amount: quote.amount, available: !clash, takenUntil: clash ? clash.endsAt : null };
  });
}
