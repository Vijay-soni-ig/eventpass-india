import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { getTicketInventoryUsage } from "./ticketInventory";
import { localDate } from "./eventFeedback";
import { eventAttendeeLimit } from "./entitlementService";
import { NEARLY_FULL_PERCENT, upcomingEventAttendees } from "./limitOffers";
import { zonedWallTimeToUtc } from "./eventReminders";

/**
 * Alerts for an organizer's own team: a stall is paid, tickets are sold, tickets or stalls are running low, and a
 * summary each morning. (A new exhibitor application is sent by exhibitorLifecycleNotificationService.)
 *
 * Who gets them is decided when they are sent (notificationEventRegistry): only active team members whose role may
 * see that thing, so nobody without access to payments learns an amount. Each has its own idempotency key, so a
 * repeated webhook, a second worker or a restart never sends one twice.
 */
const TIMEZONE = "Asia/Kolkata";
const SUMMARY_AT = "09:00";
const DAY_MS = 24 * 60 * 60_000;
export const STOCK_CHECK_EVERY_MS = 5 * 60_000;
export const SUMMARY_CHECK_EVERY_MS = 10 * 60_000;
/** A hall is "nearly full" from this share of free stalls down, once it has at least this many stalls. */
export const STALLS_LOW_PERCENT = 10;
const STALLS_LOW_MIN_TOTAL = 10;
const BATCH = 200;

export function alertMoney(amount: Prisma.Decimal | number, currency: string): string {
  const value = Number(amount);
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: Number.isInteger(value) ? 0 : 2 }).format(value);
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Queued inside the payment transaction, next to the exhibitor's own confirmation. */
export async function enqueueStallPaidAlert(tx: Prisma.TransactionClient, participationId: string, paymentId: string): Promise<void> {
  const [participation, payment] = await Promise.all([
    tx.exhibitionExhibitor.findUnique({
      where: { id: participationId },
      select: { business: { select: { companyName: true } }, exhibition: { select: { id: true, name: true, organizerId: true } }, stalls: { select: { code: true } } },
    }),
    tx.payment.findUnique({ where: { id: paymentId }, select: { amount: true, currency: true } }),
  ]);
  if (!participation?.exhibition.organizerId || !payment) return;
  const { exhibition } = participation;
  const company = participation.business.companyName?.trim() || "An exhibitor";
  const code = participation.stalls[0]?.code;
  const stall = code ? `stall ${code}` : "a stall";
  const paid = Number(payment.amount) > 0;
  await enqueueNotificationIntent({
    eventKey: `organizer-stall-paid:${paymentId}`,
    idempotencyKey: `organizer-stall-paid:${paymentId}`,
    eventType: "ORGANIZER_STALL_PAID",
    entityType: "Payment",
    entityId: paymentId,
    payload: {
      organizerId: exhibition.organizerId,
      title: `${code ? `Stall ${code}` : "A stall"} is ${paid ? "paid" : "booked"}`,
      message: paid
        ? `${company} paid ${alertMoney(payment.amount, payment.currency)} for ${stall} at ${exhibition.name}.`
        : `${company} booked ${stall} at ${exhibition.name}. There was nothing to pay.`,
      actionUrl: paid ? "/organizer/payments" : `/organizer/exhibitions/${exhibition.id}`,
    },
  }, tx);
}

/**
 * One alert per ticket order. It is off until a team member asks for it (a busy event sells hundreds of times a day),
 * so nothing is queued while nobody on the team has it on. Sales the team made at the counter are left out.
 */
export async function enqueueTicketSoldAlert(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
  const order = await tx.eventTicketOrder.findUnique({
    where: { id: orderId },
    select: { quantity: true, totalAmount: true, currency: true, counterSale: { select: { id: true } }, event: { select: { title: true, organizerId: true } } },
  });
  if (!order || order.counterSale) return;
  const wanted = await tx.$queryRaw<Array<{ found: number }>>`
    SELECT 1 AS found
      FROM notification_channel_preferences p
      JOIN organizer_memberships m ON m."userId" = p.user_id
     WHERE m."organizerId" = ${order.event.organizerId} AND m."status" = 'active'
       AND p.event_type = 'ORGANIZER_TICKET_SOLD' AND p.enabled
     LIMIT 1`;
  if (wanted.length === 0) return;
  const tickets = plural(order.quantity, "ticket");
  const free = Number(order.totalAmount) === 0;
  await enqueueNotificationIntent({
    eventKey: `organizer-ticket-sold:${orderId}`,
    idempotencyKey: `organizer-ticket-sold:${orderId}`,
    eventType: "ORGANIZER_TICKET_SOLD",
    entityType: "EventTicketOrder",
    entityId: orderId,
    payload: {
      organizerId: order.event.organizerId,
      title: `${tickets} ${free ? "booked" : "sold"}`,
      message: free ? `Someone booked ${tickets} for ${order.event.title}. They were free.` : `Someone bought ${tickets} for ${order.event.title}: ${alertMoney(order.totalAmount, order.currency)}.`,
      actionUrl: "/organizer/payments",
    },
  }, tx);
}

let lastStockCheckAt = 0;
let lastSummaryCheckAt = 0;

/** Which of these keys were queued before. Asked first, so a tick does not log a duplicate every few minutes. */
async function alreadyQueued(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await prisma.$queryRaw<Array<{ key: string }>>`SELECT idempotency_key AS key FROM notification_intents WHERE idempotency_key = ANY(${keys}::text[])`;
  return new Set(rows.map((row) => row.key));
}

type StockAlert = { key: string; eventType: "ORGANIZER_TICKETS_LOW" | "ORGANIZER_STALLS_LOW"; entityType: string; entityId: string; payload: Prisma.InputJsonObject };

/**
 * Tickets and stalls that are nearly gone, or gone. Each is told about once per level; adding more stock changes the
 * key, so the alert works again for the new total. Only sold stock counts: a basket somebody may still leave does not.
 */
export async function runOrganizerStockAlertTick(now = new Date(), { force = false, organizerId }: { force?: boolean; organizerId?: string } = {}): Promise<number> {
  if (!force && now.getTime() - lastStockCheckAt < STOCK_CHECK_EVERY_MS) return 0;
  lastStockCheckAt = now.getTime();
  const alerts = [...(await ticketStockAlerts(now, organizerId)), ...(await stallStockAlerts(now, organizerId)), ...(await attendeeLimitAlerts(now, organizerId))];
  const sent = await alreadyQueued(alerts.map((alert) => alert.key));
  let queued = 0;
  for (const alert of alerts) {
    if (sent.has(alert.key)) continue;
    const result = await enqueueNotificationIntent({
      eventKey: alert.key, idempotencyKey: alert.key, eventType: alert.eventType, entityType: alert.entityType, entityId: alert.entityId, payload: alert.payload,
    });
    if (result.created) queued += 1;
  }
  return queued;
}

const today = (now: Date) => new Date(`${localDate(now, TIMEZONE)}T00:00:00Z`);

async function ticketStockAlerts(now: Date, organizerId?: string): Promise<StockAlert[]> {
  const alerts: StockAlert[] = [];
  let cursor: string | undefined;
  for (;;) {
    const types = await prisma.eventTicketType.findMany({
      where: {
        status: "ACTIVE",
        lowStockPercent: { gt: 0 },
        capacity: { gt: 0 },
        event: {
          status: "PUBLISHED",
          archivedAt: null,
          organizer: { suspended: false },
          ...(organizerId ? { organizerId } : {}),
          moduleEnablements: { some: { moduleType: "TICKETING", enabled: true } },
          OR: [{ endDate: { gte: today(now) } }, { endDate: null, startDate: { gte: today(now) } }],
        },
      },
      orderBy: { id: "asc" },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, name: true, capacity: true, lowStockPercent: true, event: { select: { id: true, title: true, organizerId: true, exhibition: { select: { id: true } } } } },
    });
    for (const type of types) {
      const { paidOrderQuantity } = await getTicketInventoryUsage(prisma, { eventTicketTypeId: type.id }, now);
      const left = Math.max(0, type.capacity - paidOrderQuantity);
      if (left * 100 > type.capacity * type.lowStockPercent) continue;
      const soldOut = left === 0;
      alerts.push({
        key: `organizer-tickets-${soldOut ? "gone" : "low"}:${type.id}:${type.capacity}`,
        eventType: "ORGANIZER_TICKETS_LOW",
        entityType: "EventTicketType",
        entityId: type.id,
        payload: {
          organizerId: type.event.organizerId,
          title: soldOut ? `${type.name} is sold out` : `Only ${plural(left, "ticket")} left`,
          message: soldOut
            ? `All ${type.capacity} "${type.name}" tickets for ${type.event.title} are sold. Add more if the venue has room.`
            : `${left} of ${type.capacity} "${type.name}" tickets for ${type.event.title} are left.`,
          actionUrl: type.event.exhibition ? `/organizer/exhibitions/${type.event.exhibition.id}` : `/organizer/events/${type.event.id}/tickets`,
        },
      });
    }
    if (types.length < BATCH) return alerts;
    cursor = types[types.length - 1].id;
  }
}

async function stallStockAlerts(now: Date, organizerId?: string): Promise<StockAlert[]> {
  const halls = await prisma.$queryRaw<Array<{ id: string; name: string; organizerId: string; total: number; free: number }>>`
    SELECT x."id", x."name", x."organizerId", COUNT(s."id")::int AS total, COUNT(s."id") FILTER (WHERE s."status" <> 'sold')::int AS free
      FROM "exhibitions" x
      JOIN "stalls" s ON s."exhibitionId" = x."id"
      JOIN "organizers" o ON o."id" = x."organizerId" AND NOT o."suspended"
      JOIN "events" e ON e."id" = x."eventId" AND e."status" = 'PUBLISHED' AND e."archivedAt" IS NULL AND COALESCE(e."endDate", e."startDate") >= ${today(now)}
     WHERE x."status" = 'live' AND (${organizerId ?? null}::text IS NULL OR x."organizerId" = ${organizerId ?? null})
     GROUP BY x."id"
    HAVING COUNT(s."id") >= ${STALLS_LOW_MIN_TOTAL}
       AND COUNT(s."id") FILTER (WHERE s."status" <> 'sold') * 100 <= COUNT(s."id") * ${STALLS_LOW_PERCENT}`;
  return halls.map((hall) => {
    const full = hall.free === 0;
    return {
      key: `organizer-stalls-${full ? "gone" : "low"}:${hall.id}:${hall.total}`,
      eventType: "ORGANIZER_STALLS_LOW",
      entityType: "Exhibition",
      entityId: hall.id,
      payload: {
        organizerId: hall.organizerId,
        title: full ? `Every stall at ${hall.name} is sold` : `Only ${plural(hall.free, "stall")} left at ${hall.name}`,
        message: full ? `All ${hall.total} stalls are sold.` : `${hall.total - hall.free} of ${hall.total} stalls are sold.`,
        actionUrl: `/organizer/exhibitions/${hall.id}`,
      },
    };
  });
}

/**
 * Events whose attendees are close to, or at, what the organizer's plan allows. Ticket buyers are stopped there, so the
 * team hears about it while they can still add room. Told once per level; buying more attendees starts again.
 */
async function attendeeLimitAlerts(now: Date, organizerId?: string): Promise<StockAlert[]> {
  const smallest = await prisma.plan.aggregate({ where: { attendeePerEventLimit: { gt: 0 } }, _min: { attendeePerEventLimit: true } });
  if (smallest._min.attendeePerEventLimit === null) return [];
  const events = await upcomingEventAttendees(now, { organizerId, atLeast: Math.ceil((smallest._min.attendeePerEventLimit * NEARLY_FULL_PERCENT) / 100) });
  const alerts: StockAlert[] = [];
  for (const event of events) {
    const { limit, planName } = await eventAttendeeLimit(prisma, event.organizerId, event.id, now);
    if (limit === null || event.attendees * 100 < limit * NEARLY_FULL_PERCENT) continue;
    const full = event.attendees >= limit;
    const count = (n: number) => n.toLocaleString("en-IN");
    alerts.push({
      key: `organizer-attendees-${full ? "full" : "nearly"}:${event.id}:${limit}`,
      eventType: "ORGANIZER_TICKETS_LOW",
      entityType: "Event",
      entityId: event.id,
      payload: {
        organizerId: event.organizerId,
        title: full ? `${event.title} has reached its attendee limit` : `${event.title} is close to its attendee limit`,
        message: full
          ? `All ${count(limit)} attendees your ${planName} plan allows are in, so nobody else can book. Add more attendees to keep selling.`
          : `${count(event.attendees)} of the ${count(limit)} attendees your ${planName} plan allows are in. Bookings stop at ${count(limit)}.`,
        actionUrl: event.exhibitionId ? `/organizer/exhibitions/${event.exhibitionId}/tickets` : `/organizer/events/${event.id}/tickets`,
      },
    });
  }
  return alerts;
}

/** Yesterday, once it is past 09:00 in India; null before that. */
export function summaryWindow(now: Date): { day: string; from: Date; to: Date } | null {
  const day = localDate(now, TIMEZONE);
  if (now < zonedWallTimeToUtc(day, SUMMARY_AT, TIMEZONE)) return null;
  const yesterday = new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  return { day: yesterday, from: zonedWallTimeToUtc(yesterday, "00:00", TIMEZONE), to: zonedWallTimeToUtc(day, "00:00", TIMEZONE) };
}

export interface DaySummary {
  tickets: number;
  stalls: number;
  applications: number;
  /** What buyers and exhibitors paid, before refunds and fees, per currency. */
  sales: Map<string, number>;
}

const emptyDay = (): DaySummary => ({ tickets: 0, stalls: 0, applications: 0, sales: new Map() });

/** What happened on each organizer's events between two moments. Organizers with nothing to tell are left out. */
export async function collectDaySummaries(from: Date, to: Date): Promise<Map<string, DaySummary>> {
  const [orders, stalls, hallApplications, eventApplications] = await Promise.all([
    prisma.$queryRaw<Array<{ organizerId: string; currency: string; tickets: number; amount: Prisma.Decimal }>>`
      SELECT e."organizerId", o."currency", SUM(o."quantity")::int AS tickets, SUM(o."totalAmount") AS amount
        FROM "event_ticket_orders" o JOIN "events" e ON e."id" = o."eventId"
       WHERE o."status" = 'PAID' AND o."createdAt" >= ${from} AND o."createdAt" < ${to}
       GROUP BY e."organizerId", o."currency"`,
    prisma.$queryRaw<Array<{ organizerId: string; currency: string; stalls: number; amount: Prisma.Decimal }>>`
      SELECT x."organizerId", p."currency", COUNT(*)::int AS stalls, SUM(p."amount") AS amount
        FROM "stall_bookings" b
        JOIN "payments" p ON p."id" = b."paymentId"
        JOIN "exhibition_exhibitors" xe ON xe."id" = b."exhibitionExhibitorId"
        JOIN "exhibitions" x ON x."id" = b."exhibitionId"
       WHERE b."paymentStatus" = 'paid' AND xe."confirmedAt" >= ${from} AND xe."confirmedAt" < ${to} AND x."organizerId" IS NOT NULL
       GROUP BY x."organizerId", p."currency"`,
    // "invitedAt" moves when someone applies again after a cancellation, so it is the moment they applied.
    prisma.exhibitionExhibitor.findMany({ where: { invitedAt: { gte: from, lt: to }, status: { not: "cancelled" } }, select: { exhibition: { select: { organizerId: true } } } }),
    prisma.eventExhibitorParticipation.findMany({ where: { createdAt: { gte: from, lt: to } }, select: { event: { select: { organizerId: true } } } }),
  ]);
  const days = new Map<string, DaySummary>();
  const dayOf = (organizerId: string) => {
    const day = days.get(organizerId) ?? emptyDay();
    days.set(organizerId, day);
    return day;
  };
  const addSales = (day: DaySummary, currency: string, amount: Prisma.Decimal) => {
    if (Number(amount) > 0) day.sales.set(currency, (day.sales.get(currency) ?? 0) + Number(amount));
  };
  for (const row of orders) {
    const day = dayOf(row.organizerId);
    day.tickets += row.tickets;
    addSales(day, row.currency, row.amount);
  }
  for (const row of stalls) {
    const day = dayOf(row.organizerId);
    day.stalls += row.stalls;
    addSales(day, row.currency, row.amount);
  }
  for (const id of [...hallApplications.map((row) => row.exhibition.organizerId), ...eventApplications.map((row) => row.event.organizerId)]) {
    if (id) dayOf(id).applications += 1;
  }
  return days;
}

export function summaryMessage(day: DaySummary): string {
  const parts = [
    day.tickets > 0 ? `${plural(day.tickets, "ticket")} sold` : null,
    day.stalls > 0 ? `${plural(day.stalls, "stall")} booked` : null,
    day.applications > 0 ? plural(day.applications, "new exhibitor application") : null,
  ].filter(Boolean);
  const sales = [...day.sales].map(([currency, amount]) => alertMoney(amount, currency)).join(" and ");
  return `${parts.join(", ")}.${sales ? ` Sales: ${sales}, before refunds and fees.` : ""}`;
}

/** Each morning at 09:00 (India), one summary per organizer of the day before. A day with nothing in it sends nothing. */
export async function runOrganizerDailySummaryTick(now = new Date(), { force = false } = {}): Promise<number> {
  if (!force && now.getTime() - lastSummaryCheckAt < SUMMARY_CHECK_EVERY_MS) return 0;
  lastSummaryCheckAt = now.getTime();
  const window = summaryWindow(now);
  if (!window) return 0;
  const days = await collectDaySummaries(window.from, window.to);
  const live = await prisma.organizer.findMany({ where: { id: { in: [...days.keys()] }, suspended: false }, select: { id: true } });
  const keyOf = (id: string) => `organizer-daily-summary:${id}:${window.day}`;
  const sent = await alreadyQueued(live.map(({ id }) => keyOf(id)));
  let queued = 0;
  for (const { id } of live) {
    if (sent.has(keyOf(id))) continue;
    const result = await enqueueNotificationIntent({
      eventKey: keyOf(id),
      idempotencyKey: keyOf(id),
      eventType: "ORGANIZER_DAILY_SUMMARY",
      entityType: "Organizer",
      entityId: id,
      payload: { organizerId: id, title: "Your events yesterday", message: summaryMessage(days.get(id)!), actionUrl: "/organizer" },
    });
    if (result.created) queued += 1;
  }
  return queued;
}

export function resetOrganizerAlertStateForTests(): void {
  lastStockCheckAt = 0;
  lastSummaryCheckAt = 0;
}
