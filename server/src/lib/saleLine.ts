import { randomInt } from "node:crypto";
import type { Prisma, SaleLineKind } from "@prisma/client";
import { prisma } from "./prisma";
import { holdIsActive } from "./stallHolds";
import { getTicketInventoryUsage } from "./ticketInventory";

/**
 * The waiting line of a busy sale. A limited number of people choose at the same time; the others wait their turn.
 *
 * - One place per account (tickets) or per company (stalls). It lives in the database, so refreshing the page, closing
 *   it or changing phones never loses it.
 * - Everybody who is there before the sale opens gets a random place, so being first by a second is no advantage. After
 *   that it is first come, first served.
 * - Somebody who is away when their turn comes is passed over, not removed: they go in as soon as they are back.
 * - The line only decides who may choose. Stock is still checked under the Event lock, as for every order.
 */

type Db = Prisma.TransactionClient | typeof prisma;

/** How many people may choose at once. Raise or lower it with the environment when a server is bigger or smaller. */
export function placesInside(kind: SaleLineKind): number {
  const set = Number(process.env[kind === "TICKETS" ? "SALE_LINE_TICKET_PLACES" : "SALE_LINE_STALL_PLACES"]);
  return Number.isInteger(set) && set > 0 ? set : kind === "TICKETS" ? 100 : 10;
}
/** The time a person has to choose, once it is their turn. */
export const TURN_MINUTES = 10;
/** After an order they can still correct it, or try the payment again, without going back to the end. */
const AFTER_ORDER_MINUTES = 15;
/** The line opens this long before the sale does. */
export const EARLY_MINUTES = 30;
/** Someone not seen for this long is away. Longer than the slowest poll. */
const AWAY_MS = 75_000;
const SEEN_EVERY_MS = 15_000;
/** Longer lines are shown as "more than". */
export const MOST_COUNTED = 2000;
const JUST_MISSED_MS = 30 * 60_000;

const minutes = (count: number) => count * 60_000;

export type LineState =
  | { state: "none" }
  /** The line itself is not open yet. */
  | { state: "early"; opensAt: Date; joinFrom: Date }
  /** `opensAt` while the sale has not started. */
  | { state: "waiting"; opensAt: Date | null; ahead: number; minutes: number | null; pollSeconds: number }
  | { state: "in"; until: Date }
  | { state: "missed" }
  /** Nothing left to wait for. Their place is kept in case something comes back. */
  | { state: "sold_out" };

type Line = { eventId: string; kind: SaleLineKind; holderKey: string; userId: string; opensAt: Date | null; soldOut?: boolean };

const isIn = (place: { admittedAt: Date | null; expiresAt: Date | null } | null, now: Date) => Boolean(place?.admittedAt && place.expiresAt && place.expiresAt > now);

/** Before the opening: a random place below every later one. After it: the time they came. */
function sortKeyFor(opensAt: Date | null, now: Date): bigint {
  return BigInt(opensAt && now < opensAt ? randomInt(opensAt.getTime()) : now.getTime());
}

/** Lines that were full a moment ago. With thousands waiting, only one look a second reaches the database. */
const fullUntil = new Map<string, number>();

/** Lets in as many people as there is room for. One caller at a time per line; the others skip it. */
async function letPeopleIn(line: Line, now: Date): Promise<void> {
  const key = `${line.kind}:${line.eventId}`;
  if ((fullUntil.get(key) ?? 0) > now.getTime()) return;
  fullUntil.delete(key);
  await prisma.$transaction(async (tx) => {
    const [{ mine }] = await tx.$queryRaw<Array<{ mine: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${`sale-line:${key}`}, 0)) AS mine`;
    if (!mine) return;
    const inside = await tx.saleLinePlace.count({ where: { eventId: line.eventId, kind: line.kind, admittedAt: { not: null }, finishedAt: null, expiresAt: { gt: now } } });
    const room = placesInside(line.kind) - inside;
    if (room <= 0) { fullUntil.set(key, now.getTime() + 1000); return; }
    const next = await tx.saleLinePlace.findMany({
      where: { eventId: line.eventId, kind: line.kind, admittedAt: null, lastSeenAt: { gt: new Date(now.getTime() - AWAY_MS) } },
      orderBy: [{ sortKey: "asc" }, { id: "asc" }],
      take: room,
      select: { id: true },
    });
    if (next.length === 0) return;
    await tx.saleLinePlace.updateMany({ where: { id: { in: next.map((place) => place.id) }, admittedAt: null }, data: { admittedAt: now, expiresAt: new Date(now.getTime() + minutes(TURN_MINUTES)) } });
  });
}

/** Joins the line, or looks where they are in it. `again` takes a new place at the end after a missed turn. */
export async function saleLineState(line: Line, { again = false, now = new Date() } = {}): Promise<LineState> {
  const where = { eventId_kind_holderKey: { eventId: line.eventId, kind: line.kind, holderKey: line.holderKey } };
  let place = await prisma.saleLinePlace.findUnique({ where });
  if (place && isIn(place, now)) return { state: "in", until: place.expiresAt! };

  const opensAt = line.opensAt && line.opensAt > now ? line.opensAt : null;
  const joinFrom = opensAt ? new Date(opensAt.getTime() - minutes(EARLY_MINUTES)) : null;
  if (opensAt && joinFrom! > now) return { state: "early", opensAt, joinFrom: joinFrom! };

  if (!place) {
    await prisma.saleLinePlace.createMany({ data: { eventId: line.eventId, kind: line.kind, holderKey: line.holderKey, userId: line.userId, sortKey: sortKeyFor(opensAt, now), lastSeenAt: now }, skipDuplicates: true });
  } else if (place.admittedAt) {
    // Their turn is over. When others wait they say themselves that they want another one, so a page left open
    // somewhere doesn't take turn after turn.
    const missed = !place.finishedAt && place.expiresAt! > new Date(now.getTime() - JUST_MISSED_MS);
    if (missed && !again && (await lineIsBusy(line, now))) return { state: "missed" };
    await prisma.saleLinePlace.updateMany({ where: { id: place.id, admittedAt: place.admittedAt }, data: { sortKey: sortKeyFor(opensAt, now), admittedAt: null, expiresAt: null, finishedAt: null, lastSeenAt: now } });
  } else if (now.getTime() - place.lastSeenAt.getTime() > SEEN_EVERY_MS) {
    await prisma.saleLinePlace.updateMany({ where: { id: place.id }, data: { lastSeenAt: now } });
  }

  if (!opensAt) {
    if (line.soldOut) return { state: "sold_out" };
    await letPeopleIn(line, now);
  }
  place = await prisma.saleLinePlace.findUniqueOrThrow({ where });
  if (isIn(place, now)) return { state: "in", until: place.expiresAt! };

  const ahead = opensAt ? 0 : await countAhead(line, place, now);
  return { state: "waiting", opensAt, ahead, minutes: opensAt ? null : await waitMinutes(line, ahead, now), pollSeconds: pollSeconds(ahead, opensAt, now) };
}

async function lineIsBusy(line: Line, now: Date): Promise<boolean> {
  const [waiting, inside] = await Promise.all([
    prisma.saleLinePlace.findFirst({ where: { eventId: line.eventId, kind: line.kind, admittedAt: null, lastSeenAt: { gt: new Date(now.getTime() - AWAY_MS) } }, select: { id: true } }),
    prisma.saleLinePlace.count({ where: { eventId: line.eventId, kind: line.kind, admittedAt: { not: null }, finishedAt: null, expiresAt: { gt: now } } }),
  ]);
  return Boolean(waiting) || inside >= placesInside(line.kind);
}

/** People in front who are there right now, counted up to MOST_COUNTED + 1. */
async function countAhead(line: Line, place: { id: string; sortKey: bigint }, now: Date): Promise<number> {
  const [{ ahead }] = await prisma.$queryRaw<Array<{ ahead: number }>>`
    SELECT COUNT(*)::int AS ahead FROM (
      SELECT 1 FROM "sale_line_places"
       WHERE "eventId" = ${line.eventId} AND "kind" = ${line.kind}::"SaleLineKind" AND "admittedAt" IS NULL
         AND ("sortKey" < ${place.sortKey} OR ("sortKey" = ${place.sortKey} AND "id" < ${place.id}))
         AND "lastSeenAt" > ${new Date(now.getTime() - AWAY_MS)}
       LIMIT ${MOST_COUNTED + 1}) AS "front"`;
  return ahead;
}

/** A guess from how many people went in lately. Null until there is something to go by. */
async function waitMinutes(line: Line, ahead: number, now: Date): Promise<number | null> {
  if (ahead > MOST_COUNTED) return null;
  const lately = await prisma.saleLinePlace.aggregate({
    where: { eventId: line.eventId, kind: line.kind, admittedAt: { gt: new Date(now.getTime() - minutes(TURN_MINUTES)) } },
    _count: true, _min: { admittedAt: true },
  });
  const over = lately._min.admittedAt ? (now.getTime() - lately._min.admittedAt.getTime()) / 60_000 : 0;
  // Everybody who went in at the opening went in at once, so the pace only shows after a few minutes.
  if (over < 3 || lately._count <= placesInside(line.kind)) return null;
  return Math.max(1, Math.ceil((ahead + 1) / ((lately._count - placesInside(line.kind)) / over)));
}

/** People far back ask less often. Nobody asks less often than AWAY_MS allows. */
function pollSeconds(ahead: number, opensAt: Date | null, now: Date): number {
  const usual = ahead > MOST_COUNTED ? 30 : ahead > 300 ? 15 : 5;
  if (!opensAt) return usual;
  const untilOpen = Math.ceil((opensAt.getTime() - now.getTime()) / 1000);
  return Math.min(20, untilOpen + 1 + randomInt(4));
}

/** True when it is their turn. For a quick look before any lock is taken. */
export async function hasTurn(eventId: string, kind: SaleLineKind, holderKey: string, now = new Date()): Promise<boolean> {
  return isIn(await prisma.saleLinePlace.findUnique({ where: { eventId_kind_holderKey: { eventId, kind, holderKey } } }), now);
}

export class SaleLineError extends Error {
  readonly status = 409;
  constructor(readonly code: "LINE_TURN" | "STALLS_NOT_OPEN", message: string) { super(message); }
}
const NOT_YOUR_TURN = "Your turn to choose is over. Join the line again.";

/** Uses their turn inside the transaction that holds the tickets or the stall, and lets the next person in. */
export async function takeTurn(tx: Db, eventId: string, kind: SaleLineKind, holderKey: string, now: Date): Promise<void> {
  const place = await tx.saleLinePlace.findUnique({ where: { eventId_kind_holderKey: { eventId, kind, holderKey } } });
  if (!place || !isIn(place, now)) throw new SaleLineError("LINE_TURN", NOT_YOUR_TURN);
  if (place.finishedAt) return;
  const until = new Date(Math.max(place.expiresAt!.getTime(), now.getTime() + minutes(AFTER_ORDER_MINUTES)));
  await tx.saleLinePlace.update({ where: { id: place.id }, data: { finishedAt: now, expiresAt: until } });
}

// ---------- Tickets ----------

/** Refuses a buyer whose turn it isn't, before they touch the Event lock everybody shares. */
export async function assertTicketTurn(eventId: string, userId: string): Promise<void> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { ticketLineEnabled: true } });
  if (event?.ticketLineEnabled && !(await hasTurn(eventId, "TICKETS", userId))) throw new SaleLineError("LINE_TURN", NOT_YOUR_TURN);
}

export async function takeTicketTurn(tx: Db, eventId: string, userId: string, now: Date): Promise<void> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { ticketLineEnabled: true } });
  if (event?.ticketLineEnabled) await takeTurn(tx, eventId, "TICKETS", userId, now);
}

type TicketSale = { opensAt: Date | null; soldOut: boolean };
const ticketSales = new Map<string, { readUntil: number; sale: Promise<TicketSale> }>();

/** When the sale opens and whether anything is left. Read once every few seconds, however many people are waiting. */
export function ticketSale(eventId: string, now = new Date()): Promise<TicketSale> {
  const known = ticketSales.get(eventId);
  if (known && known.readUntil > now.getTime()) return known.sale;
  const sale = readTicketSale(eventId, now);
  ticketSales.set(eventId, { readUntil: now.getTime() + 5000, sale });
  sale.catch(() => ticketSales.delete(eventId));
  if (ticketSales.size > 200) for (const [id, entry] of ticketSales) if (entry.readUntil <= now.getTime()) ticketSales.delete(id);
  return sale;
}

async function readTicketSale(eventId: string, now: Date): Promise<TicketSale> {
  const types = await prisma.eventTicketType.findMany({
    where: { eventId, status: "ACTIVE", OR: [{ saleEndsAt: null }, { saleEndsAt: { gt: now } }] },
    select: { id: true, legacyTicketTypeId: true, capacity: true, saleStartsAt: true },
  });
  const onSale = types.filter((type) => !type.saleStartsAt || type.saleStartsAt <= now);
  if (onSale.length === 0) {
    const starts = types.flatMap((type) => (type.saleStartsAt ? [type.saleStartsAt.getTime()] : []));
    return { opensAt: starts.length > 0 ? new Date(Math.min(...starts)) : null, soldOut: starts.length === 0 };
  }
  for (const type of onSale) {
    const usage = await getTicketInventoryUsage(prisma, { legacyTicketTypeId: type.legacyTicketTypeId, eventTicketTypeId: type.id }, now);
    if (usage.totalConsumedQuantity < type.capacity) return { opensAt: null, soldOut: false };
  }
  return { opensAt: null, soldOut: true };
}

// ---------- Stalls ----------

/**
 * Stalls that can be booked from a set moment go through the line from then on. A stall the organizer keeps for one
 * exhibitor is theirs already and needs neither.
 */
export async function assertStallTurn(exhibitionId: string, participationId: string, businessId: string, stallId: string, now = new Date()): Promise<string | null> {
  const exhibition = await prisma.exhibition.findUnique({ where: { id: exhibitionId }, select: { event: { select: { id: true, stallBookingOpensAt: true } } } });
  const event = exhibition?.event;
  if (!event?.stallBookingOpensAt) return null;
  const stall = await prisma.stall.findUnique({ where: { id: stallId }, select: { heldForId: true, heldUntil: true } });
  if (stall?.heldForId === participationId && holdIsActive(stall, now)) return null;
  if (event.stallBookingOpensAt > now) throw new SaleLineError("STALLS_NOT_OPEN", "Stall booking has not opened yet.");
  if (!(await hasTurn(event.id, "STALLS", businessId, now))) throw new SaleLineError("LINE_TURN", NOT_YOUR_TURN);
  return event.id;
}
