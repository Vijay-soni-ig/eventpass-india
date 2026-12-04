import { notHeldWhere } from "./stallHolds";
import { prisma } from "./prisma";

export interface StallSummary {
  /** Cheapest price among stalls that can still be booked; null when none are free. */
  startingPrice: number | null;
  available: number;
  total: number;
}

export interface StallTypeSummary {
  stallType: string | null;
  size: string | null;
  priceFrom: number;
  priceTo: number;
  available: number;
  total: number;
}

/**
 * Stall inventory at a glance for many exhibitions in two grouped queries (never one
 * query per event). Reads availability straight from Stall.status, the same source the
 * stall picker uses, so the list can never promise stalls the picker will not show.
 */
export async function getStallSummaries(exhibitionIds: string[]): Promise<Map<string, StallSummary>> {
  const result = new Map<string, StallSummary>();
  if (exhibitionIds.length === 0) return result;
  const [totals, free] = await Promise.all([
    prisma.stall.groupBy({ by: ["exhibitionId"], where: { exhibitionId: { in: exhibitionIds } }, _count: { _all: true } }),
    prisma.stall.groupBy({ by: ["exhibitionId"], where: { exhibitionId: { in: exhibitionIds }, status: "available", ...notHeldWhere() }, _count: { _all: true }, _min: { price: true } }),
  ]);
  for (const row of totals) result.set(row.exhibitionId, { startingPrice: null, available: 0, total: row._count._all });
  for (const row of free) {
    const entry = result.get(row.exhibitionId);
    if (!entry) continue;
    entry.available = row._count._all;
    entry.startingPrice = row._min.price === null ? null : Number(row._min.price);
  }
  return result;
}

/** One exhibition's stalls grouped by type and size (e.g. "Premium 4m × 4m"), with price range and availability. */
export async function getStallTypeSummary(exhibitionId: string): Promise<{ summary: StallSummary; types: StallTypeSummary[] }> {
  const [all, free] = await Promise.all([
    prisma.stall.groupBy({ by: ["stallType", "size"], where: { exhibitionId }, _count: { _all: true }, _min: { price: true }, _max: { price: true } }),
    prisma.stall.groupBy({ by: ["stallType", "size"], where: { exhibitionId, status: "available", ...notHeldWhere() }, _count: { _all: true }, _min: { price: true } }),
  ]);
  const key = (row: { stallType: string | null; size: string | null }) => `${row.stallType ?? ""}|${row.size ?? ""}`;
  const freeByKey = new Map(free.map((row) => [key(row), row]));
  const types: StallTypeSummary[] = all.map((row) => ({
    stallType: row.stallType,
    size: row.size,
    priceFrom: Number(row._min.price ?? 0),
    priceTo: Number(row._max.price ?? 0),
    available: freeByKey.get(key(row))?._count._all ?? 0,
    total: row._count._all,
  }));
  // Cheapest first so the list reads like a price ladder.
  types.sort((a, b) => a.priceFrom - b.priceFrom || (a.stallType ?? "").localeCompare(b.stallType ?? ""));
  const freePrices = free.map((row) => (row._min.price === null ? null : Number(row._min.price))).filter((price): price is number => price !== null);
  return {
    summary: {
      startingPrice: freePrices.length ? Math.min(...freePrices) : null,
      available: types.reduce((sum, row) => sum + row.available, 0),
      total: types.reduce((sum, row) => sum + row.total, 0),
    },
    types,
  };
}
