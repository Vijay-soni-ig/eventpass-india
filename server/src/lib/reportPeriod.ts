import { Prisma } from "@prisma/client";
import { z } from "zod";

/** The dates a report is limited to. Days are counted in India time, where the events run. */
export interface ReportPeriod { from: string | null; to: string | null }

const INDIA_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export function isRealDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const day = z.string().refine(isRealDay, "Choose a real date");
/** `?from=2026-12-01&to=2026-12-31`, both days included. */
export const periodQuery = { from: day.optional(), to: day.optional() };

export const periodOf = (query: { from?: string; to?: string }): ReportPeriod | null =>
  query.from || query.to ? { from: query.from ?? null, to: query.to ?? null } : null;

const startOf = (value: string) => new Date(Date.parse(`${value}T00:00:00.000Z`) - INDIA_OFFSET_MS);

/** Whether a stored time falls in the period. */
export function periodCondition(column: Prisma.Sql, period: ReportPeriod | null | undefined): Prisma.Sql {
  if (!period) return Prisma.sql`TRUE`;
  return Prisma.sql`(${period.from ? Prisma.sql`${column} >= ${startOf(period.from)}` : Prisma.sql`TRUE`}
    AND ${period.to ? Prisma.sql`${column} < ${new Date(startOf(period.to).getTime() + DAY_MS)}` : Prisma.sql`TRUE`})`;
}

/** The India day of a stored time, as YYYY-MM-DD. */
export const indiaDay = (column: Prisma.Sql): Prisma.Sql => Prisma.sql`to_char((${column} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;

/** One bar of a chart. */
export interface ReportGroup { key: string; label: string; value: number }
