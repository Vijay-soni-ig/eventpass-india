import { prisma } from "./prisma";

export interface OrganizerTrendDay {
  date: string;
  tickets: number;
  /** Ticket and stall money collected that day; null when the caller may not see revenue. */
  revenue: number | null;
}

export interface OrganizerTrends {
  days: OrganizerTrendDay[];
  topEvents: Array<{ id: string; title: string; tickets: number; revenue: number | null }>;
}

const MAX_DAYS = 120;
const dayKey = (value: Date) => value.toISOString().slice(0, 10);

function buckets(from: Date, to: Date): string[] {
  const out: string[] = [];
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
  while (cursor <= end && out.length < MAX_DAYS) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

/**
 * Daily tickets issued and money collected across the organizers the caller may see, plus the busiest events.
 * Revenue is only read for organizers where the caller has payment access; without any, revenue is null.
 */
export async function getOrganizerTrends(params: { organizerIds: string[]; revenueOrganizerIds: string[]; from: Date; to: Date }): Promise<OrganizerTrends> {
  const { organizerIds, revenueOrganizerIds, from, to } = params;
  const range = { gte: from, lte: to };
  const includeRevenue = revenueOrganizerIds.length > 0;
  const eventScope = { organizerId: { in: organizerIds }, archivedAt: null };

  const [tickets, orders, stalls] = await Promise.all([
    prisma.eventTicket.findMany({
      where: { event: eventScope, status: { notIn: ["CANCELLED", "REFUNDED"] }, createdAt: range },
      select: { createdAt: true, eventId: true },
    }),
    includeRevenue
      ? prisma.eventTicketOrder.findMany({
          where: { event: { organizerId: { in: revenueOrganizerIds }, archivedAt: null }, status: { in: ["PAID", "REFUNDED"] }, createdAt: range },
          select: { createdAt: true, totalAmount: true, eventId: true },
        })
      : Promise.resolve([]),
    includeRevenue
      ? prisma.stallBooking.findMany({
          where: { exhibition: { organizerId: { in: revenueOrganizerIds } }, paymentStatus: { in: ["paid", "refunded", "partially_refunded"] }, createdAt: range },
          select: { createdAt: true, amountPaid: true },
        })
      : Promise.resolve([]),
  ]);

  const days = new Map(buckets(from, to).map((date) => [date, { tickets: 0, revenue: 0 }]));
  const perEvent = new Map<string, { tickets: number; revenue: number }>();
  const eventRow = (id: string) => perEvent.get(id) ?? perEvent.set(id, { tickets: 0, revenue: 0 }).get(id)!;

  for (const t of tickets) {
    const day = days.get(dayKey(t.createdAt));
    if (day) day.tickets++;
    eventRow(t.eventId).tickets++;
  }
  for (const o of orders) {
    const amount = Number(o.totalAmount);
    const day = days.get(dayKey(o.createdAt));
    if (day) day.revenue += amount;
    eventRow(o.eventId).revenue += amount;
  }
  for (const s of stalls) {
    const day = days.get(dayKey(s.createdAt));
    if (day) day.revenue += Number(s.amountPaid ?? 0);
  }

  const top = [...perEvent.entries()]
    .sort((a, b) => (includeRevenue ? b[1].revenue - a[1].revenue : 0) || b[1].tickets - a[1].tickets)
    .filter(([, v]) => v.tickets > 0 || v.revenue > 0)
    .slice(0, 5);
  const titles = top.length ? await prisma.event.findMany({ where: { id: { in: top.map(([id]) => id) } }, select: { id: true, title: true } }) : [];
  const titleOf = new Map(titles.map((e) => [e.id, e.title]));

  return {
    days: [...days.entries()].map(([date, v]) => ({ date, tickets: v.tickets, revenue: includeRevenue ? Math.round(v.revenue * 100) / 100 : null })),
    topEvents: top.map(([id, v]) => ({ id, title: titleOf.get(id) ?? "Event", tickets: v.tickets, revenue: includeRevenue ? Math.round(v.revenue * 100) / 100 : null })),
  };
}
