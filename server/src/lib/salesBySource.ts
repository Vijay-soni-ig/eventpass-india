import { prisma } from "./prisma";

export interface SourceSales { source: string | null; orders: number; tickets: number; revenue: number | null }

/** Paid orders by the link the buyer came from, busiest first. Orders without a link name have a null source. */
export async function eventSalesBySource(eventId: string, withMoney: boolean): Promise<SourceSales[]> {
  const rows = await prisma.eventTicketOrder.groupBy({
    by: ["source"],
    where: { eventId, status: "PAID" },
    _count: { _all: true },
    _sum: { quantity: true, totalAmount: true },
  });
  return rows
    .map((row) => ({ source: row.source, orders: row._count._all, tickets: row._sum.quantity ?? 0, revenue: withMoney ? Number(row._sum.totalAmount ?? 0) : null }))
    .sort((a, b) => b.orders - a.orders);
}
