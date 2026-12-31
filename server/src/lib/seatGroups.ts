import { randomBytes } from "node:crypto";
import { takeTicketTurn } from "./saleLine";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { checkoutPaymentOptions } from "./directPayments";
import { assertWithinEventAttendeeLimit } from "./entitlementService";
import { eventHasEnded } from "./eventLifecycle";
import { assertCompanionRule, DEFAULT_LAYOUT, freeSeatSql, seatLabel } from "./eventSeats";
import { localDay } from "./eventDays";
import { assertTicketTypeSellable, isWithinSaleWindow, loadTicketTypeForHold } from "./eventTicketHolds";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { canTakePaidOrders } from "./paymentAccounts";
import { eventStartInstant } from "./refundWindow";

type Tx = Prisma.TransactionClient;

export const MIN_GROUP_SEATS = 2;
export const MAX_GROUP_SEATS = 10;
/** Until someone in the group has paid. Holding seats costs nothing before that, so it is short. */
export const FIRST_PAYMENT_MINUTES = 15;
/** Checkouts that nobody finishes can stretch the time before the first payment to this, counted from the start. */
export const LONGEST_UNPAID_MINUTES = 30;
/** Counted from the start, once someone has paid. */
export const KEEP_MINUTES = 120;
/** With less time than this before sales end nobody could finish. */
const SHORTEST_MINUTES = 10;
/** One person can start this many groups for an event in a day. */
export const MAX_GROUPS_PER_DAY = 3;

const minutes = (count: number) => count * 60_000;

export class SeatGroupError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly token?: string) {
    super(message);
  }
}

const isOpen = (now: Date) => ({ endedAt: null, expiresAt: { gt: now } }) satisfies Prisma.EventSeatGroupWhereInput;
const LIVE_TICKET = ["ACTIVE", "USED"] as const;

/** The open group of this event behind a link, or null. A link that is over changes nothing: its seats may still be free to everyone. */
export async function openGroupId(db: Tx | typeof prisma, eventId: string, token: string | null | undefined, now: Date): Promise<string | null> {
  if (!token) return null;
  return (await db.eventSeatGroup.findFirst({ where: { token, eventId, ...isOpen(now) }, select: { id: true } }))?.id ?? null;
}

/** Keeps these seats for a group of friends and makes its link. */
export async function startSeatGroup(input: { eventId: string; userId: string; seatIds: string[] }) {
  const seatIds = [...new Set(input.seatIds)];
  if (seatIds.length < MIN_GROUP_SEATS) throw new SeatGroupError(400, "GROUP_TOO_SMALL", "Choose at least two seats to book with friends");
  const event = await prisma.event.findUnique({ where: { id: input.eventId }, select: { organizerId: true } });
  if (!event) throw new SeatGroupError(404, "EVENT_NOT_FOUND", "Event not found");
  const paidOnSale = canTakePaidOrders(await checkoutPaymentOptions(event.organizerId));

  const group = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT /* seat-group */ "id" FROM "events" WHERE "id" = ${input.eventId} FOR UPDATE`;
    const now = new Date();
    await takeTicketTurn(tx, input.eventId, input.userId, now);
    const layout = await tx.eventSeatLayout.findUnique({ where: { eventId: input.eventId }, select: { friendBookingAllowed: true } });
    if (!(layout ?? DEFAULT_LAYOUT).friendBookingAllowed) throw new SeatGroupError(409, "GROUP_OFF", "The organizer doesn't take bookings with friends for this event");

    const started = await tx.eventSeatGroup.findMany({ where: { eventId: input.eventId, startedByUserId: input.userId, createdAt: { gt: new Date(now.getTime() - minutes(24 * 60)) } }, orderBy: { createdAt: "desc" } });
    const open = started.find((one) => !one.endedAt && one.expiresAt > now);
    if (open) throw new SeatGroupError(409, "GROUP_OPEN", "You already keep seats for friends at this event. Finish or end that booking first.", open.token);
    if (started.length >= MAX_GROUPS_PER_DAY) throw new SeatGroupError(429, "GROUP_LIMIT", `You started ${MAX_GROUPS_PER_DAY} bookings with friends for this event today. Try again tomorrow, or buy the seats in one order.`);

    const seats = await tx.eventSeat.findMany({ where: { id: { in: seatIds }, eventId: input.eventId }, select: { eventTicketTypeId: true } });
    if (seats.length !== seatIds.length) throw new SeatGroupError(404, "SEAT_NOT_FOUND", "Seat not found");
    const countOf = new Map<string, number>();
    for (const seat of seats) countOf.set(seat.eventTicketTypeId, (countOf.get(seat.eventTicketTypeId) ?? 0) + 1);
    const typeIds = [...countOf.keys()].sort();
    await tx.$queryRaw`SELECT "id" FROM "event_ticket_types" WHERE "id" IN (${Prisma.join(typeIds)}) ORDER BY "id" FOR UPDATE`;
    let keepUntil = now.getTime() + minutes(KEEP_MINUTES);
    for (const typeId of typeIds) {
      const ticket = await loadTicketTypeForHold(tx, typeId, input.eventId, now);
      // Everyone chooses their own day at the checkout, for an exhibition that asks for one.
      const firstDay = ticket?.event.startDate?.toISOString().slice(0, 10);
      const today = localDay(now, ticket?.event.timezone ?? "Asia/Kolkata");
      assertTicketTypeSellable(ticket, { quantity: countOf.get(typeId)!, visitDate: firstDay && firstDay < today ? today : firstDay }, now);
      if (Number(ticket.price) > 0 && !paidOnSale) throw new Error("SALE_CLOSED");
      if (ticket.saleEndsAt) keepUntil = Math.min(keepUntil, ticket.saleEndsAt.getTime());
    }
    const times = await tx.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { startDate: true, startTime: true, timezone: true } });
    const start = times.startTime ? eventStartInstant(times) : null;
    if (start && start > now) keepUntil = Math.min(keepUntil, start.getTime());
    if (keepUntil - now.getTime() < minutes(SHORTEST_MINUTES)) throw new SeatGroupError(409, "GROUP_TOO_LATE", "There isn't enough time left to book with friends. Buy the seats in one order instead.");
    await assertWithinEventAttendeeLimit(tx, event.organizerId, input.eventId, seatIds.length, now);
    await assertCompanionRule(tx, { seatIds, userId: input.userId, now });

    const created = await tx.eventSeatGroup.create({
      data: {
        eventId: input.eventId, startedByUserId: input.userId, token: randomBytes(18).toString("base64url"),
        keepUntil: new Date(keepUntil), expiresAt: new Date(Math.min(keepUntil, now.getTime() + minutes(FIRST_PAYMENT_MINUTES))),
      },
    });
    const kept = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "event_seats" s SET "groupId" = ${created.id}, "heldByReservationId" = NULL, "updatedAt" = ${now}
       WHERE s."id" IN (${Prisma.join(seatIds)}) AND ${freeSeatSql(now)}
   RETURNING s."id"`;
    if (kept.length !== seatIds.length) throw new Error("SEAT_TAKEN");
    return created;
  });
  await logAudit({ actorUserId: input.userId, action: "eventSeatGroup.started", entityType: "EventSeatGroup", entityId: group.id, metadata: { eventId: input.eventId, seats: seatIds.length, keepUntil: group.keepUntil } });
  return group;
}

/**
 * Someone with the link is at the checkout, so the group stays open as long as their order is held, but one unpaid order
 * after another keeps nobody's seats for longer than LONGEST_UNPAID_MINUTES. Once someone has paid, the time is the full one already.
 */
export async function keepGroupForOrder(tx: Tx, groupId: string, until: Date) {
  const { createdAt, expiresAt, keepUntil, endedAt } = await tx.eventSeatGroup.findUniqueOrThrow({ where: { id: groupId } });
  if (endedAt) return;
  const next = new Date(Math.min(keepUntil.getTime(), until.getTime(), createdAt.getTime() + minutes(LONGEST_UNPAID_MINUTES)));
  if (next > expiresAt) await tx.eventSeatGroup.updateMany({ where: { id: groupId, endedAt: null, expiresAt: { lt: next } }, data: { expiresAt: next } });
}

/** A buyer sent the reference of a direct payment. That counts as paying, so their friends get the full time. */
export async function keepGroupsOfReservations(tx: Tx, orderId: string, now: Date) {
  await tx.$executeRaw`
    UPDATE "event_seat_groups" g SET "expiresAt" = g."keepUntil"
     WHERE g."endedAt" IS NULL AND g."expiresAt" > ${now}
       AND g."id" IN (SELECT s."groupId" FROM "event_seats" s JOIN "event_ticket_reservations" r ON r."id" = s."heldByReservationId" WHERE r."orderId" = ${orderId})`;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0]?.slice(0, 40) || "Guest";

/**
 * Tickets of an order now sit in their seats. The rest of the group gets the full time, a group in which every seat is
 * bought is over, and whoever started it hears that a friend is in.
 */
export async function seatGroupPaid(tx: Tx, order: { id: string; eventId: string; userId: string }, ticketIds: string[], now = new Date()) {
  if (ticketIds.length === 0) return;
  const seats = await tx.eventSeat.findMany({
    where: { ticketId: { in: ticketIds }, group: { endedAt: null, expiresAt: { gt: now } } },
    include: { group: true, ticket: { select: { attendeeName: true } } }, orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }],
  });
  for (const groupId of [...new Set(seats.map((seat) => seat.groupId!))].sort()) {
    // Two friends paying at once take turns, so the last one sees that every seat is bought.
    await tx.$queryRaw`SELECT "id" FROM "event_seat_groups" WHERE "id" = ${groupId} FOR UPDATE`;
    const mine = seats.filter((seat) => seat.groupId === groupId);
    const group = mine[0].group!;
    const left = await tx.eventSeat.count({ where: { groupId, OR: [{ ticketId: null }, { ticket: { status: { notIn: [...LIVE_TICKET] } } }] } });
    await tx.eventSeatGroup.update({ where: { id: groupId }, data: left === 0 ? { endedAt: now } : { expiresAt: group.keepUntil } });
    if (group.startedByUserId === order.userId) continue;
    const event = await tx.event.findUniqueOrThrow({ where: { id: order.eventId }, select: { title: true } });
    await enqueueNotificationIntent({
      eventKey: `event-seat-friend:${groupId}:${order.id}`,
      idempotencyKey: `event-seat-friend:${groupId}:${order.id}`,
      eventType: "EVENT_SEAT_FRIEND_JOINED",
      entityType: "EventSeatGroup",
      entityId: groupId,
      payload: { userId: group.startedByUserId, eventId: order.eventId, eventTitle: event.title, friend: firstName(mine[0].ticket!.attendeeName), seatLabel: mine.map(seatLabel).join("; "), left: String(left), actionUrl: `/together/${group.token}` },
    }, tx);
  }
}

/** The starter gives back every seat nobody bought. A friend who is paying at this moment keeps theirs. */
export async function endSeatGroup(token: string, userId: string) {
  const ended = await prisma.eventSeatGroup.updateMany({ where: { token, startedByUserId: userId, ...isOpen(new Date()) }, data: { endedAt: new Date() } });
  const group = await prisma.eventSeatGroup.findFirst({ where: { token, startedByUserId: userId }, select: { id: true, eventId: true } });
  if (!group) throw new SeatGroupError(404, "GROUP_NOT_FOUND", "Booking not found");
  if (ended.count > 0) await logAudit({ actorUserId: userId, action: "eventSeatGroup.ended", entityType: "EventSeatGroup", entityId: group.id, metadata: { eventId: group.eventId } });
}

/** Groups that ran out of time. Their seats are free from that moment by themselves; this closes the books and tells the starter. */
export async function closeExpiredSeatGroups(now = new Date(), batchSize = 200): Promise<number> {
  const due = await prisma.eventSeatGroup.findMany({ where: { endedAt: null, expiresAt: { lte: now } }, orderBy: { expiresAt: "asc" }, take: batchSize, include: { event: { select: { title: true } } } });
  let closed = 0;
  for (const group of due) {
    closed += await prisma.$transaction(async (tx) => {
      const { count } = await tx.eventSeatGroup.updateMany({ where: { id: group.id, endedAt: null, expiresAt: { lte: now } }, data: { endedAt: group.expiresAt } });
      if (count === 0) return 0;
      const bought = await tx.eventSeat.count({ where: { groupId: group.id, ticket: { status: { in: [...LIVE_TICKET] } } } });
      await enqueueNotificationIntent({
        eventKey: `event-seat-group-ended:${group.id}`,
        idempotencyKey: `event-seat-group-ended:${group.id}`,
        eventType: "EVENT_SEAT_GROUP_ENDED",
        entityType: "EventSeatGroup",
        entityId: group.id,
        payload: { userId: group.startedByUserId, eventId: group.eventId, eventTitle: group.event.title, bought: String(bought), actionUrl: `/event/${group.eventId}/tickets` },
      }, tx);
      return 1;
    });
  }
  return closed;
}

/** The booking behind a link, for anyone who has it. Names are first names, and only for someone who is signed in. */
export async function seatGroupView(token: string, viewer: { id: string } | null, now = new Date()) {
  const group = await prisma.eventSeatGroup.findUnique({
    where: { token },
    include: {
      startedBy: { select: { fullName: true } },
      event: { select: { id: true, title: true, status: true, visibility: true, archivedAt: true, startDate: true, endDate: true, startTime: true, venue: true, city: true, coverImageUrl: true, moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } } } },
      seats: {
        orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }],
        include: {
          ticket: { select: { status: true, userId: true, attendeeName: true } },
          heldByReservation: { select: { status: true, expiresAt: true, userId: true } },
          eventTicketType: { select: { name: true, price: true, currency: true, status: true, saleStartsAt: true, saleEndsAt: true } },
        },
      },
    },
  });
  if (!group) return null;
  const { event } = group;
  const onSale = event.status === "PUBLISHED" && event.visibility === "public" && !event.archivedAt && event.moduleEnablements.length > 0 && !eventHasEnded(event, now)
    && group.seats.every((seat) => isWithinSaleWindow(seat.eventTicketType, now.getTime()));
  const seats = group.seats.map((seat) => {
    const ticket = seat.ticket && (LIVE_TICKET as readonly string[]).includes(seat.ticket.status) ? seat.ticket : null;
    const hold = !ticket && seat.heldByReservation?.status === "ACTIVE" && seat.heldByReservation.expiresAt > now ? seat.heldByReservation : null;
    const owner = ticket?.userId ?? hold?.userId;
    return {
      id: seat.id, section: seat.section, row: seat.row, number: seat.number, accessible: seat.accessible, companionOf: seat.companionOfSeatId, limitedView: seat.limitedView,
      ticketTypeName: seat.eventTicketType.name, price: Number(seat.eventTicketType.price), currency: seat.eventTicketType.currency,
      state: ticket || seat.blocked ? "taken" as const : hold ? "paying" as const : "free" as const,
      mine: !!viewer && owner === viewer.id,
      name: viewer && ticket ? firstName(ticket.attendeeName) : null,
    };
  });
  const complete = seats.length > 0 && seats.every((seat) => seat.state === "taken");
  return {
    status: complete ? "complete" as const : group.endedAt || group.expiresAt <= now ? "ended" as const : onSale ? "open" as const : "not_on_sale" as const,
    expiresAt: group.expiresAt,
    keepUntil: group.keepUntil,
    /** Nobody has paid yet, so the time is still the short one. */
    waitingForFirst: !seats.some((seat) => seat.state === "taken") && group.expiresAt < group.keepUntil,
    startedByMe: viewer?.id === group.startedByUserId,
    starterName: viewer ? firstName(group.startedBy.fullName ?? "") : null,
    event: { id: event.id, title: event.title, startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, venue: event.venue, city: event.city, coverImageUrl: event.coverImageUrl },
    seats,
  };
}

/** The bookings with friends this person started that are still open, so they find the link again. */
export async function mySeatGroups(userId: string, now = new Date()) {
  const groups = await prisma.eventSeatGroup.findMany({ where: { startedByUserId: userId, ...isOpen(now) }, orderBy: { createdAt: "desc" }, select: { token: true, expiresAt: true, event: { select: { id: true, title: true } } } });
  return groups.map(({ event, ...group }) => ({ ...group, eventId: event.id, eventTitle: event.title }));
}
